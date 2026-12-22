import * as THREE from 'three';
import {
  CameraMode,
  CarState,
  GamePhase,
  GameSettings,
  ReplayFrame,
  ReplayPayload,
  TrackData,
} from '../types';
import { RaceAudioEngine } from './audio';
import { buildFormulaCar, FormulaCarRig } from './carModel';
import { computeCarWorldTransform, createInitialCarState, DrivingInput, stepCarPhysics } from './physics';
import { computeGhostDeltaMs, interpolateReplayFrame } from './replay';
import { buildCircuitWorld, BuiltCircuitWorld } from './sceneBuilder';
import { sampleTrackAt } from './trackGenerator';

export interface HudTelemetrySnapshot {
  phase: GamePhase;
  speedKmh: number;
  gear: number;
  rpm: number;
  drsActive: boolean;
  drifting: boolean;
  railContact: boolean;
  lapTimeMs: number;
  lapProgress: number;
  deltaMs: number | null;
  currentDayIndex: number;
  activeBridgeIndex: number;
  zoneLabel: string;
  nextTurn: {
    number: number;
    distanceM: number;
    direction: 'left' | 'right';
    severity: 1 | 2 | 3;
  } | null;
  countdownStep: number; // 3, 2, 1, 0 (GO)
  cameraMode: CameraMode;
  yearMapOpen: boolean;
  nightMode: boolean;
  mirrorEnabled: boolean;
}

export interface EngineCallbacks {
  onHudUpdate: (snap: HudTelemetrySnapshot) => void;
  onCountdownStep: (step: number) => void;
  onLapFinished: (payload: ReplayPayload, car: CarState) => void;
  onPhaseChange: (phase: GamePhase) => void;
}

interface SmokeParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  active: boolean;
}

/**
 * Generates a realistic Mediterranean coastal reflection cubemap via PMREMGenerator
 * so clearcoat F1 paintwork, chrome exhausts, and emerald glass skyscrapers reflect sunlit sky & sea.
 */
function buildCoastalEnvTexture(renderer: THREE.WebGLRenderer, night: boolean): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();

  // Sky / sea gradient sphere
  const domeGeo = new THREE.SphereGeometry(60, 24, 16);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { uNight: { value: night ? 1 : 0 } },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uNight;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 dayTop = vec3(0.24, 0.56, 0.85);
        vec3 dayHor = vec3(1.0, 0.96, 0.86);
        vec3 dayBot = vec3(0.10, 0.44, 0.48);

        vec3 nightTop = vec3(0.05, 0.10, 0.22);
        vec3 nightHor = vec3(0.14, 0.26, 0.42);
        vec3 nightBot = vec3(0.03, 0.08, 0.14);

        vec3 topC = mix(dayTop, nightTop, uNight);
        vec3 horC = mix(dayHor, nightHor, uNight);
        vec3 botC = mix(dayBot, nightBot, uNight);

        vec3 col = d.y >= 0.0
          ? mix(horC, topC, pow(d.y, 0.65))
          : mix(horC * 0.75, botC, pow(-d.y, 0.5));

        // Crisp bright studio/sun reflection lobes for clearcoat car specular highlights
        vec3 sunDir = normalize(vec3(0.62, 0.42, 0.7));
        float sunSpec = pow(max(0.0, dot(d, sunDir)), 28.0);
        col += mix(vec3(2.8, 2.55, 2.1), vec3(0.8, 1.35, 2.0), uNight) * sunSpec;

        // Secondary soft fill band for sleek curved bodywork reflections
        vec3 fillDir = normalize(vec3(-0.7, 0.55, -0.45));
        float fillSpec = pow(max(0.0, dot(d, fillDir)), 10.0);
        col += mix(vec3(0.65, 0.85, 0.95), vec3(0.25, 0.45, 0.7), uNight) * fillSpec;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  envScene.add(dome);

  const rt = pmrem.fromScene(envScene, 0.03);
  domeGeo.dispose();
  domeMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

export class T1RaceEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private mirrorCamera: THREE.PerspectiveCamera;
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private envDayTex: THREE.Texture;
  private envNightTex: THREE.Texture;

  private world: BuiltCircuitWorld | null = null;
  private carRig: FormulaCarRig;
  private ghostRig: FormulaCarRig;
  private mapBeacon: THREE.Mesh;

  private smokePool: SmokeParticle[] = [];
  private smokeCursor = 0;
  private smokeTimer = 0;

  private track: TrackData | null = null;
  private car: CarState = createInitialCarState();
  private phase: GamePhase = 'landing';
  private cameraMode: CameraMode = 'chase';
  private yearMapOpen = false;
  private settings: GameSettings;
  private callbacks: EngineCallbacks;
  public audio: RaceAudioEngine;

  // Replay & ghost state
  private recordedFrames: ReplayFrame[] = [];
  private lastRecordMs = -100;
  private activeGhost: ReplayPayload | null = null;
  private replayPlaybackPayload: ReplayPayload | null = null;
  private replayPlaybackMs = 0;

  // Countdown state
  private countdownElapsed = 0;
  private lastCountdownShown = -1;

  // Camera smoothing & map orbit
  private camPosSmooth = new THREE.Vector3(0, 12, -20);
  private camLookSmooth = new THREE.Vector3(0, 4, 20);
  private camShake = 0;
  private orbitAngle = 0;
  private mapOrbitYaw = 0.55;
  private mapOrbitPitch = 0.86;
  private mapOrbitZoom = 1.0;
  private mapTarget = new THREE.Vector3();
  private mapTargetDesired = new THREE.Vector3();
  private mapDragging = false;
  private mapLastX = 0;
  private mapLastY = 0;

  // Input state
  private keys = new Set<string>();
  private touchInput: DrivingInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private prevGamepadButtons: boolean[] = [];

  // Loop
  private rafId = 0;
  private lastFrameTime = 0;
  private hudThrottle = 0;
  private exhaustHot = 0;

  constructor(container: HTMLElement, settings: GameSettings, callbacks: EngineCallbacks) {
    this.container = container;
    this.settings = { ...settings };
    this.callbacks = callbacks;
    this.audio = new RaceAudioEngine();
    this.audio.setVolume(settings.sfxVolume);
    this.audio.setMusicEnabled(settings.musicEnabled);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.2, 6500);
    this.mirrorCamera = new THREE.PerspectiveCamera(58, 2.8, 0.3, 1400);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.domElement.className = 't1-canvas';
    this.container.appendChild(this.renderer.domElement);

    // Pre-generate PMREM coastal sky environment maps for car clearcoat & skyscraper glass reflections
    this.envDayTex = buildCoastalEnvTexture(this.renderer, false);
    this.envNightTex = buildCoastalEnvTexture(this.renderer, true);

    // Mediterranean Coastal Lighting
    this.hemiLight = new THREE.HemisphereLight(0x9cd6f0, 0x266564, 1.12);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e2, 2.15);
    this.sunLight.position.set(140, 190, 160);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 900;
    const d = 135;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00045;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Player car & Cyan translucent Ghost car
    this.carRig = buildFormulaCar(false);
    this.scene.add(this.carRig.root);

    this.ghostRig = buildFormulaCar(true);
    this.ghostRig.root.visible = false;
    this.scene.add(this.ghostRig.root);

    // Year Map vertical car beacon
    const beaconGeo = new THREE.CylinderGeometry(1.5, 3.6, 175, 12);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0xea3829,
      transparent: true,
      opacity: 0.88,
    });
    this.mapBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    this.mapBeacon.visible = false;
    this.scene.add(this.mapBeacon);

    // Tire smoke particle pool
    const smokeGeo = new THREE.SphereGeometry(0.45, 7, 7);
    for (let i = 0; i < 48; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf1f5f9,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(smokeGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.smokePool.push({
        mesh,
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.6,
        active: false,
      });
    }

    this.applyTheme(this.settings.nightMode);
    this.applyQuality(this.settings.graphicsQuality);
    this.handleResize();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.bindMapPointerEvents();

    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private bindMapPointerEvents(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      if (!this.yearMapOpen) return;
      this.mapDragging = true;
      this.mapLastX = e.clientX;
      this.mapLastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.yearMapOpen || !this.mapDragging) return;
      const dx = e.clientX - this.mapLastX;
      const dy = e.clientY - this.mapLastY;
      this.mapLastX = e.clientX;
      this.mapLastY = e.clientY;
      this.mapOrbitYaw -= dx * 0.0065;
      this.mapOrbitPitch = THREE.MathUtils.clamp(this.mapOrbitPitch + dy * 0.0055, 0.24, 1.48);
    });
    const endDrag = () => {
      this.mapDragging = false;
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener(
      'wheel',
      (e) => {
        if (!this.yearMapOpen) return;
        e.preventDefault();
        this.mapOrbitZoom = THREE.MathUtils.clamp(this.mapOrbitZoom + e.deltaY * 0.0008, 0.35, 2.0);
      },
      { passive: false }
    );
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      if (this.phase === 'racing' || this.phase === 'countdown' || this.phase === 'replay') {
        e.preventDefault();
      }
    }
    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  public setTouchControl(partial: Partial<DrivingInput>): void {
    Object.assign(this.touchInput, partial);
  }

  public loadTrack(track: TrackData, ghost: ReplayPayload | null = null): void {
    if (this.world) {
      this.scene.remove(this.world.group);
      this.world.dispose();
      this.world = null;
    }

    this.track = track;
    this.activeGhost = ghost;
    this.world = buildCircuitWorld(track, this.settings.nightMode);
    this.scene.add(this.world.group);

    this.mapTarget.set(track.bounds.center.x, 14, track.bounds.center.z);
    this.mapTargetDesired.copy(this.mapTarget);

    this.resetCarToGrid();
    this.applyTheme(this.settings.nightMode);

    // Snap camera gracefully behind car at grid
    const sp = sampleTrackAt(track, 0);
    this.camPosSmooth.copy(sp.pos).addScaledVector(sp.tangent, -8).addScaledVector(sp.up, 3.2);
    this.camLookSmooth.copy(sp.pos).addScaledVector(sp.tangent, 18).addScaledVector(sp.up, 1.4);
  }

  public setGhost(ghost: ReplayPayload | null): void {
    this.activeGhost = ghost;
  }

  public getTrack(): TrackData | null {
    return this.track;
  }

  public getPhase(): GamePhase {
    return this.phase;
  }

  public getSettings(): GameSettings {
    return { ...this.settings };
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...partial };
    if (partial.sfxVolume !== undefined) this.audio.setVolume(this.settings.sfxVolume);
    if (partial.musicEnabled !== undefined) this.audio.setMusicEnabled(this.settings.musicEnabled);
    if (partial.nightMode !== undefined) this.applyTheme(this.settings.nightMode);
    if (partial.graphicsQuality !== undefined) this.applyQuality(this.settings.graphicsQuality);
    this.emitHud();
  }

  public applyTheme(nightMode: boolean): void {
    this.settings.nightMode = nightMode;

    // Seamless coastal mist matching ocean horizon shader
    const fogColor = nightMode ? 0x0b1523 : 0xd6e0d4;
    const fogDensity = this.yearMapOpen
      ? nightMode
        ? 0.0002
        : 0.00014
      : nightMode
        ? 0.00088
        : 0.00056;

    this.scene.background = new THREE.Color(fogColor);
    this.scene.fog = new THREE.FogExp2(fogColor, fogDensity);
    this.scene.environment = nightMode ? this.envNightTex : this.envDayTex;
    this.renderer.toneMappingExposure = nightMode ? 1.0 : 1.04;

    if (nightMode) {
      this.hemiLight.color.setHex(0x4b6a96);
      this.hemiLight.groundColor.setHex(0x0c1824);
      this.hemiLight.intensity = 0.85;
      this.sunLight.color.setHex(0xa8ccff);
      this.sunLight.intensity = 1.05;
    } else {
      this.hemiLight.color.setHex(0x96cef0);
      this.hemiLight.groundColor.setHex(0x1f5956);
      this.hemiLight.intensity = 0.96;
      this.sunLight.color.setHex(0xfff4df);
      this.sunLight.intensity = 1.85;
    }

    if (this.world) {
      this.world.applyNightMode(nightMode);
    }

    // Car headlights in night mode
    this.carRig.headlights.forEach((l) => {
      l.intensity = nightMode ? 360 : 0;
    });
    this.carRig.headlightGlows.forEach((g) => {
      g.visible = nightMode;
    });
  }

  public applyQuality(quality: 'auto' | 'high' | 'low'): void {
    const dpr = window.devicePixelRatio || 1;
    if (quality === 'low') {
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
    } else if (quality === 'high') {
      this.renderer.setPixelRatio(Math.min(2, dpr));
      this.renderer.shadowMap.enabled = true;
    } else {
      this.renderer.setPixelRatio(Math.min(1.75, dpr));
      this.renderer.shadowMap.enabled = true;
    }
  }

  public setPhase(phase: GamePhase): void {
    this.phase = phase;
    if (phase !== 'racing' && phase !== 'countdown') {
      this.audio.setEngineActive(false);
    }
    this.callbacks.onPhaseChange(phase);
    this.emitHud();
  }

  public startCountdown(): void {
    if (!this.track) return;
    this.audio.unlock();
    this.yearMapOpen = false;
    this.mapBeacon.visible = false;
    this.resetCarToGrid();
    this.recordedFrames = [];
    this.lastRecordMs = -100;
    this.countdownElapsed = 0;
    this.lastCountdownShown = -1;
    this.phase = 'countdown';
    this.audio.setEngineActive(true);
    this.callbacks.onPhaseChange('countdown');
    this.emitHud();
  }

  public startReplayPlayback(payload: ReplayPayload): void {
    if (!this.track) return;
    this.replayPlaybackPayload = payload;
    this.replayPlaybackMs = 0;
    this.yearMapOpen = false;
    this.mapBeacon.visible = false;
    this.ghostRig.root.visible = false;
    this.phase = 'replay';
    this.audio.setEngineActive(true);
    this.callbacks.onPhaseChange('replay');
    this.emitHud();
  }

  public resetCarToGrid(): void {
    this.car = createInitialCarState();
    this.ghostRig.root.visible = false;
    if (this.track) {
      computeCarWorldTransform(
        this.track,
        0,
        0,
        0,
        this.carRig.root.position,
        this.carRig.root.quaternion
      );
      const sp = sampleTrackAt(this.track, 0);
      this.camPosSmooth.copy(sp.pos).addScaledVector(sp.tangent, -5.2).addScaledVector(sp.up, 2.05);
      this.camLookSmooth.copy(sp.pos).addScaledVector(sp.tangent, 16).addScaledVector(sp.up, 1.15);
    }
  }

  public resetCarToCenterline(): void {
    if (this.phase !== 'racing') return;
    this.car.lat = 0;
    this.car.latVel = 0;
    this.car.headingOffset = 0;
    this.car.speed = Math.min(this.car.speed, 16);
    this.car.railHitTimer = 0;
    this.audio.playUiClick();
  }

  public cycleCamera(): CameraMode {
    const order: CameraMode[] = ['chase', 'cockpit', 'bumper'];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.cameraMode = next;
    this.emitHud();
    return next;
  }

  public toggleNightMode(): boolean {
    this.applyTheme(!this.settings.nightMode);
    this.emitHud();
    return this.settings.nightMode;
  }

  public toggleMirror(): boolean {
    this.settings.mirrorEnabled = !this.settings.mirrorEnabled;
    this.emitHud();
    return this.settings.mirrorEnabled;
  }

  public toggleYearMap(forceState?: boolean): boolean {
    this.yearMapOpen = forceState !== undefined ? forceState : !this.yearMapOpen;
    this.mapBeacon.visible = this.yearMapOpen;
    if (this.yearMapOpen && this.track) {
      this.mapTargetDesired.set(this.track.bounds.center.x, 14, this.track.bounds.center.z);
      this.mapOrbitZoom = 1.0;
    }
    this.applyTheme(this.settings.nightMode);
    this.emitHud();
    return this.yearMapOpen;
  }

  public focusMapOverview(): void {
    if (!this.track) return;
    this.mapTargetDesired.set(this.track.bounds.center.x, 14, this.track.bounds.center.z);
    this.mapOrbitZoom = 1.0;
    this.mapOrbitPitch = 0.86;
  }

  public focusMapOnCar(): void {
    if (!this.track) return;
    this.mapTargetDesired.copy(this.carRig.root.position);
    this.mapOrbitZoom = 0.42;
    this.mapOrbitPitch = 0.62;
  }

  public focusMapOnPeak(): void {
    if (!this.track || !this.track.towers.length) return;
    let peak = this.track.towers[0];
    for (const t of this.track.towers) {
      if (t.height > peak.height) peak = t;
    }
    this.mapTargetDesired.set(peak.pos.x, peak.pos.y + peak.height * 0.45, peak.pos.z);
    this.mapOrbitZoom = 0.48;
    this.mapOrbitPitch = 0.56;
  }

  public togglePause(): void {
    if (this.phase === 'racing') {
      this.phase = 'paused';
      this.audio.setEngineActive(false);
      this.callbacks.onPhaseChange('paused');
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = 'racing';
      this.audio.setEngineActive(true);
      this.callbacks.onPhaseChange('racing');
      this.emitHud();
    }
  }

  public capturePhotoDataUrl(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  private readDrivingInput(): DrivingInput {
    let throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    let brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    let steer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1;
    let handbrake = this.keys.has('Space');

    if (this.settings.autoThrottle && brake < 0.1) {
      throttle = 1;
    }

    throttle = Math.max(throttle, this.touchInput.throttle);
    brake = Math.max(brake, this.touchInput.brake);
    if (Math.abs(this.touchInput.steer) > 0.05) steer = this.touchInput.steer;
    handbrake = handbrake || this.touchInput.handbrake;

    // Standard Gamepad / Steering Wheel polling
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const axisX = pad.axes[0] || 0;
      if (Math.abs(axisX) > 0.12) steer = THREE.MathUtils.clamp(axisX, -1, 1);
      const rt = pad.buttons[7]?.value || 0;
      const lt = pad.buttons[6]?.value || 0;
      if (rt > 0.08) throttle = Math.max(throttle, rt);
      if (lt > 0.08) brake = Math.max(brake, lt);
      if (pad.buttons[0]?.pressed || pad.buttons[1]?.pressed) handbrake = true;

      const b3 = !!pad.buttons[3]?.pressed;
      const b2 = !!pad.buttons[2]?.pressed;
      if (b3 && !this.prevGamepadButtons[3]) this.cycleCamera();
      if (b2 && !this.prevGamepadButtons[2]) this.resetCarToCenterline();
      this.prevGamepadButtons[3] = b3;
      this.prevGamepadButtons[2] = b2;
      break;
    }

    return { throttle, brake, steer, handbrake };
  }

  private spawnSmoke(worldPos: THREE.Vector3, intensity: number): void {
    const p = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.smokePool.length;
    p.active = true;
    p.age = 0;
    p.life = 0.42 + Math.random() * 0.25;
    p.mesh.visible = true;
    p.mesh.position.copy(worldPos);
    p.mesh.position.y += 0.22;
    p.mesh.scale.setScalar(0.55 + intensity * 0.4);
    p.vel.set((Math.random() - 0.5) * 2.2, 1.4 + Math.random() * 1.3, (Math.random() - 0.5) * 2.2);
    const mat = p.mesh.material as THREE.MeshBasicMaterial;
    mat.color.setHex(this.settings.nightMode ? 0x94a3b8 : 0xf1f5f9);
    mat.opacity = 0.44 * intensity;
  }

  private updateSmoke(dt: number): void {
    for (const p of this.smokePool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const prog = p.age / p.life;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.scale.setScalar(0.65 + prog * 2.1);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - prog) * 0.34;
    }
  }

  private updateCarVisuals(
    rig: FormulaCarRig,
    s: number,
    lat: number,
    headingOffset: number,
    steerAngle: number,
    wheelSpin: number,
    brake: number,
    throttle: number,
    driftIntensity: number,
    rpm = 0.3
  ): void {
    if (!this.track) return;
    computeCarWorldTransform(this.track, s, lat, headingOffset, rig.root.position, rig.root.quaternion);

    // Subtle chassis pitch & roll suspension feel
    const pitch = (brake * 0.032 - throttle * 0.018) * (this.settings.reducedMotion ? 0.2 : 1);
    const roll =
      (-steerAngle * 0.045 - driftIntensity * Math.sign(steerAngle || 1) * 0.028) *
      (this.settings.reducedMotion ? 0.2 : 1);
    rig.chassisGroup.rotation.x += (pitch - rig.chassisGroup.rotation.x) * 0.18;
    rig.chassisGroup.rotation.z += (roll - rig.chassisGroup.rotation.z) * 0.18;

    const visualSteer = -steerAngle * 0.44;
    rig.frontLeftPivot.rotation.y = visualSteer;
    rig.frontRightPivot.rotation.y = visualSteer;
    for (const w of rig.wheels) {
      w.rotation.x = wheelSpin;
    }

    // Brake LED glow
    rig.brakeLightMat.emissiveIntensity = brake > 0.1 ? 3.5 : 0.45;

    // Hot titanium exhaust glow only at high redline RPM (>84%)
    if (rig === this.carRig) {
      const targetHot = Math.max(0, (rpm - 0.84) * 6.0) * (0.35 + throttle * 0.65);
      this.exhaustHot += (targetHot - this.exhaustHot) * 0.18;
      const cCool = new THREE.Color(0x141210);
      const cHot = new THREE.Color(0xff5a1f);
      rig.exhaustGlowMat.color.copy(cCool).lerp(cHot, THREE.MathUtils.clamp(this.exhaustHot, 0, 1));
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (!this.track) return;

    // 1. Simulation step by phase
    if (this.phase === 'countdown') {
      this.countdownElapsed += dt;
      const step =
        this.countdownElapsed < 0.9
          ? 3
          : this.countdownElapsed < 1.8
            ? 2
            : this.countdownElapsed < 2.7
              ? 1
              : 0;
      if (step !== this.lastCountdownShown) {
        this.lastCountdownShown = step;
        this.audio.playCountdownTone(step === 0);
        this.callbacks.onCountdownStep(step);
      }
      const input = this.readDrivingInput();
      const targetRpm = 0.18 + input.throttle * 0.76;
      this.car.rpm += (targetRpm - this.car.rpm) * 0.15;
      this.audio.updateTelemetry(this.car.rpm, input.throttle, 0, 0, false, 1);

      if (this.countdownElapsed >= 2.75) {
        this.phase = 'racing';
        this.callbacks.onPhaseChange('racing');
      }
    } else if (this.phase === 'racing') {
      const input = this.readDrivingInput();
      const res = stepCarPhysics(this.car, this.track, input, dt);

      if (res.railHitIntensity > 0) {
        this.audio.playRailHit(res.railHitIntensity);
        if (!this.settings.reducedMotion) {
          this.camShake = Math.max(this.camShake, 0.34 + res.railHitIntensity * 0.44);
        }
      }

      // Record replay frame at ~20 Hz
      if (this.car.lapTimeMs - this.lastRecordMs >= 50 || res.finishedLap) {
        this.lastRecordMs = this.car.lapTimeMs;
        this.recordedFrames.push({
          t: Math.round(this.car.lapTimeMs),
          s: this.car.s,
          lat: this.car.lat,
          yawOff: this.car.headingOffset,
          speed: this.car.speed,
          steer: this.car.steerAngle,
          brake: this.car.brake,
        });
      }

      this.updateCarVisuals(
        this.carRig,
        this.car.s,
        this.car.lat,
        this.car.headingOffset,
        this.car.steerAngle,
        this.car.wheelSpin,
        this.car.brake,
        this.car.throttle,
        this.car.driftIntensity,
        this.car.rpm
      );

      // Update live 3D ghost car if present
      if (this.activeGhost && this.activeGhost.frames.length > 1) {
        const gf = interpolateReplayFrame(this.activeGhost.frames, this.car.lapTimeMs);
        if (gf) {
          this.ghostRig.root.visible = true;
          this.updateCarVisuals(
            this.ghostRig,
            gf.s,
            gf.lat,
            gf.yawOff,
            gf.steer,
            this.car.wheelSpin,
            gf.brake,
            0.6,
            0,
            0.6
          );
        }
      } else {
        this.ghostRig.root.visible = false;
      }

      // Rear-tire drift smoke
      if (this.car.driftIntensity > 0.16 && this.car.speed > 10) {
        this.smokeTimer += dt;
        if (this.smokeTimer > 0.032) {
          this.smokeTimer = 0;
          const rearL = new THREE.Vector3(-0.92, 0.15, -1.52).applyMatrix4(this.carRig.root.matrixWorld);
          const rearR = new THREE.Vector3(0.92, 0.15, -1.52).applyMatrix4(this.carRig.root.matrixWorld);
          this.spawnSmoke(rearL, this.car.driftIntensity);
          this.spawnSmoke(rearR, this.car.driftIntensity);
        }
      }

      this.audio.updateTelemetry(
        this.car.rpm,
        this.car.throttle,
        Math.abs(this.car.speed) * 3.6,
        this.car.driftIntensity,
        this.car.onKerb,
        this.car.gear
      );

      if (res.finishedLap) {
        this.phase = 'finished';
        this.audio.setEngineActive(false);
        const payload: ReplayPayload = {
          v: 1,
          u: this.track.profile.username,
          ms: Math.round(this.car.lapTimeMs),
          q: [...this.car.sectors] as [number, number, number, number],
          topKmh: Math.round(this.car.topSpeedKmh),
          hits: this.car.railHits,
          frames: this.recordedFrames,
        };
        this.callbacks.onLapFinished(payload, { ...this.car });
        this.callbacks.onPhaseChange('finished');
      }
    } else if (this.phase === 'replay' && this.replayPlaybackPayload) {
      this.replayPlaybackMs += dt * 1000;
      const totalMs = Math.max(1000, this.replayPlaybackPayload.ms);
      if (this.replayPlaybackMs > totalMs) {
        this.replayPlaybackMs = 0;
      }
      const rf = interpolateReplayFrame(this.replayPlaybackPayload.frames, this.replayPlaybackMs);
      if (rf) {
        this.car.s = rf.s;
        this.car.lat = rf.lat;
        this.car.headingOffset = rf.yawOff;
        this.car.speed = rf.speed;
        this.car.lapTimeMs = this.replayPlaybackMs;
        this.car.lapProgress = THREE.MathUtils.clamp(rf.s / this.track.totalLength, 0, 1);
        this.car.wheelSpin += (rf.speed / 0.37) * dt;
        const kmh = Math.abs(rf.speed) * 3.6;
        this.car.gear = Math.min(7, Math.max(1, Math.floor(kmh / 40) + 1));
        this.car.rpm = 0.38 + ((kmh % 42) / 42) * 0.56;
        this.updateCarVisuals(
          this.carRig,
          rf.s,
          rf.lat,
          rf.yawOff,
          rf.steer,
          this.car.wheelSpin,
          rf.brake,
          0.8,
          0,
          this.car.rpm
        );
        this.audio.updateTelemetry(this.car.rpm, 0.72, kmh, 0, false, this.car.gear);
      }
    }

    this.updateSmoke(dt);

    // Move directional sun shadow frustum with the car aligned to sky sunDir (0.62, 0.34, 0.7)
    this.sunLight.position.set(
      this.carRig.root.position.x + 140,
      this.carRig.root.position.y + 185,
      this.carRig.root.position.z + 158
    );
    this.sunLight.target.position.copy(this.carRig.root.position);
    this.sunLight.target.updateMatrixWorld();

    if (this.yearMapOpen) {
      this.mapBeacon.position.set(
        this.carRig.root.position.x,
        this.carRig.root.position.y + 88,
        this.carRig.root.position.z
      );
    }

    // 2. Update Camera
    this.updateCamera(dt);

    // 3. Animate procedural sky dome clouds, turquoise ocean waves, and sailboats
    if (this.world) {
      this.world.updateAnimation(now * 0.001, this.camera.position);
    }

    // 4. Render Main View + Optional Rear-View Mirror PIP
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.render(this.scene, this.camera);

    if (
      this.settings.mirrorEnabled &&
      !this.yearMapOpen &&
      (this.phase === 'racing' || this.phase === 'countdown') &&
      w >= 640
    ) {
      const mw = Math.min(256, Math.round(w * 0.2));
      const mh = Math.round(mw * 0.34);
      const mx = Math.round((w - mw) * 0.5);
      const my = h - mh - 18;

      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.carRig.root.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.carRig.root.quaternion);
      const rearPos = this.carRig.root.position
        .clone()
        .addScaledVector(up, 1.38)
        .addScaledVector(forward, -0.45);
      const rearLook = rearPos.clone().addScaledVector(forward, -42).addScaledVector(up, 0.45);

      this.mirrorCamera.aspect = mw / mh;
      this.mirrorCamera.updateProjectionMatrix();
      this.mirrorCamera.position.copy(rearPos);
      this.mirrorCamera.up.copy(up);
      this.mirrorCamera.lookAt(rearLook);

      this.renderer.setScissorTest(true);
      this.renderer.setScissor(mx, my, mw, mh);
      this.renderer.setViewport(mx, my, mw, mh);
      this.renderer.clearDepth();
      this.renderer.render(this.scene, this.mirrorCamera);
      this.renderer.setScissorTest(false);
    }

    // 5. Emit HUD state (~30 Hz)
    this.hudThrottle += dt;
    if (this.hudThrottle >= 0.032) {
      this.hudThrottle = 0;
      this.emitHud();
    }
  };

  private updateCamera(dt: number): void {
    if (!this.track) return;

    if (this.yearMapOpen) {
      if (!this.mapDragging && !this.settings.reducedMotion) {
        this.mapOrbitYaw += dt * 0.08;
      }
      this.mapTarget.lerp(this.mapTargetDesired, 1 - Math.exp(-8 * dt));
      const dist = Math.max(480, this.track.bounds.radius * 2.05) * this.mapOrbitZoom;
      const camX = this.mapTarget.x + Math.cos(this.mapOrbitYaw) * Math.cos(this.mapOrbitPitch) * dist;
      const camY = Math.max(25, this.mapTarget.y + Math.sin(this.mapOrbitPitch) * dist + 30);
      const camZ = this.mapTarget.z + Math.sin(this.mapOrbitYaw) * Math.cos(this.mapOrbitPitch) * dist;

      this.camera.fov += (46 - this.camera.fov) * 0.1;
      this.camera.updateProjectionMatrix();
      this.camera.position.lerp(new THREE.Vector3(camX, camY, camZ), 0.14);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.mapTarget);
      return;
    }

    if (this.phase === 'landing' || this.phase === 'prerace') {
      // Dramatic sunlit coastal flyover gliding over the start straight, skyline, and F1 car
      this.orbitAngle += dt * (this.settings.reducedMotion ? 0.015 : 0.14);
      const sp = sampleTrackAt(this.track, this.phase === 'landing' ? 18 : 0);
      const isLanding = this.phase === 'landing';

      const targetPos = isLanding
        ? sp.pos
            .clone()
            .addScaledVector(sp.tangent, -24 + Math.sin(this.orbitAngle * 0.8) * 6)
            .addScaledVector(sp.right, 10 + Math.cos(this.orbitAngle * 0.6) * 5)
            .addScaledVector(sp.up, 7.2 + Math.sin(this.orbitAngle * 0.5) * 1.4)
        : sp.pos
            .clone()
            .addScaledVector(sp.tangent, -7.2 + Math.sin(this.orbitAngle) * 1.8)
            .addScaledVector(sp.right, 3.6 + Math.cos(this.orbitAngle) * 1.8)
            .addScaledVector(sp.up, 2.55);

      const lookAt = isLanding
        ? sp.pos.clone().addScaledVector(sp.tangent, 38).addScaledVector(sp.up, 4.2)
        : sp.pos.clone().addScaledVector(sp.tangent, 6).addScaledVector(sp.up, 1.35);

      this.camera.fov += ((isLanding ? 58 : 54) - this.camera.fov) * 0.08;
      this.camera.updateProjectionMatrix();
      this.camera.position.lerp(targetPos, 0.06);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(lookAt);
      return;
    }

    // Active Racing / Countdown / Replay / Finished Cameras
    const carPos = this.carRig.root.position;
    const carQuat = this.carRig.root.quaternion;
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(carQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(carQuat);
    const right = new THREE.Vector3(-1, 0, 0).applyQuaternion(carQuat);

    const speedKmh = Math.abs(this.car.speed) * 3.6;
    const speedRatio = THREE.MathUtils.clamp(speedKmh / 275, 0, 1);

    let targetFov = 64 + speedRatio * 17 + (this.car.drsActive ? 3.2 : 0);
    if (this.settings.reducedMotion) targetFov = 64;

    if (this.phase === 'finished') {
      this.orbitAngle += dt * 0.42;
      const desired = carPos
        .clone()
        .add(new THREE.Vector3(Math.cos(this.orbitAngle) * 8.5, 3.1, Math.sin(this.orbitAngle) * 8.5));
      this.camera.position.lerp(desired, 0.06);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(carPos.x, carPos.y + 0.95, carPos.z);
      return;
    }

    if (this.cameraMode === 'cockpit') {
      // Broadcast T-Cam directly above the Halo
      const desired = carPos.clone().addScaledVector(up, 1.36).addScaledVector(forward, -0.22);
      const look = carPos.clone().addScaledVector(forward, 36).addScaledVector(up, 0.75);
      this.camera.position.copy(desired);
      this.camera.up.copy(up);
      this.camera.lookAt(look);
      targetFov += 4;
    } else if (this.cameraMode === 'bumper') {
      const desired = carPos.clone().addScaledVector(up, 0.7).addScaledVector(forward, 2.3);
      const look = carPos.clone().addScaledVector(forward, 44).addScaledVector(up, 0.65);
      this.camera.position.copy(desired);
      this.camera.up.copy(up);
      this.camera.lookAt(look);
      targetFov += 6;
    } else {
      // Punchy git.gp chase camera looking slightly over rear wing to reveal sculpted F1 bodywork, halo & front slicks
      const followDist = 5.15 + speedRatio * 1.1;
      const followHeight = 2.38 + speedRatio * 0.22;
      const lateralLook = this.car.steerAngle * 0.95;

      const desiredPos = carPos
        .clone()
        .addScaledVector(forward, -followDist)
        .addScaledVector(up, followHeight)
        .addScaledVector(right, lateralLook * 0.35);

      const desiredLook = carPos
        .clone()
        .addScaledVector(forward, 15.5)
        .addScaledVector(up, 1.02)
        .addScaledVector(right, lateralLook * 0.72);

      const smooth = 1 - Math.exp(-13 * dt);
      this.camPosSmooth.lerp(desiredPos, smooth);
      this.camLookSmooth.lerp(desiredLook, 1 - Math.exp(-17 * dt));

      this.camera.position.copy(this.camPosSmooth);
      this.camera.up.lerp(up, 0.14).normalize();
      this.camera.lookAt(this.camLookSmooth);
    }

    if (this.camShake > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.camShake;
      this.camera.position.y += (Math.random() - 0.5) * this.camShake * 0.7;
      this.camShake *= Math.exp(-9 * dt);
    } else if (this.car.onKerb && speedKmh > 40 && !this.settings.reducedMotion) {
      this.camera.position.y += (Math.random() - 0.5) * 0.055;
    }

    this.camera.fov += (targetFov - this.camera.fov) * 0.12;
    this.camera.updateProjectionMatrix();
  }

  private findUpcomingTurn(): HudTelemetrySnapshot['nextTurn'] {
    if (!this.track || !this.track.turns.length) return null;
    const L = this.track.totalLength;
    const s = ((this.car.s % L) + L) % L;

    let best: HudTelemetrySnapshot['nextTurn'] = null;
    let bestDist = Infinity;

    for (const t of this.track.turns) {
      let dist = t.entryS - s;
      if (dist < -20) dist += L;
      if (dist >= -12 && dist < 240 && dist < bestDist) {
        bestDist = dist;
        best = {
          number: t.number,
          distanceM: Math.max(0, Math.round(dist)),
          direction: t.direction,
          severity: t.severity,
        };
      }
    }
    return best;
  }

  private emitHud(): void {
    if (!this.track) return;
    const sp = sampleTrackAt(this.track, this.car.s);
    const deltaMs =
      this.phase === 'racing'
        ? computeGhostDeltaMs(this.activeGhost, this.car.s, this.car.lapTimeMs)
        : null;

    const day = this.track.profile.days[sp.dayIndex];
    let zoneLabel = 'COASTAL';
    if (sp.isBridge) zoneLabel = 'OPEN WATER';
    else if (day && day.level >= 4) zoneLabel = 'PEAK COMMITS';
    else if (day && day.level >= 2) zoneLabel = 'DOWNTOWN';
    else if (day && day.level === 1) zoneLabel = 'HARBORFRONT';

    this.callbacks.onHudUpdate({
      phase: this.phase,
      speedKmh: Math.round(Math.abs(this.car.speed) * 3.6),
      gear: this.car.gear,
      rpm: this.car.rpm,
      drsActive: this.car.drsActive,
      drifting: this.car.drifting,
      railContact: this.car.railHitTimer > 0,
      lapTimeMs: this.car.lapTimeMs,
      lapProgress: this.car.lapProgress,
      deltaMs,
      currentDayIndex: sp.dayIndex,
      activeBridgeIndex: sp.bridgeIndex,
      zoneLabel,
      nextTurn: this.findUpcomingTurn(),
      countdownStep: this.lastCountdownShown,
      cameraMode: this.cameraMode,
      yearMapOpen: this.yearMapOpen,
      nightMode: this.settings.nightMode,
      mirrorEnabled: this.settings.mirrorEnabled,
    });
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.audio.setEngineActive(false);
    this.audio.setMusicEnabled(false);
    this.envDayTex.dispose();
    this.envNightTex.dispose();
    if (this.world) this.world.dispose();
    this.renderer.dispose();
  }
}
