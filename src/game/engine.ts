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

export class T1RaceEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private mirrorCamera: THREE.PerspectiveCamera;
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;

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
  private mapOrbitPitch = 0.92;
  private mapOrbitZoom = 1.0;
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

  constructor(container: HTMLElement, settings: GameSettings, callbacks: EngineCallbacks) {
    this.container = container;
    this.settings = { ...settings };
    this.callbacks = callbacks;
    this.audio = new RaceAudioEngine();
    this.audio.setVolume(settings.sfxVolume);
    this.audio.setMusicEnabled(settings.musicEnabled);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 6500);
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

    // Lighting
    this.hemiLight = new THREE.HemisphereLight(0xf6f5f4, 0xcbc7c5, 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfffaf2, 1.45);
    this.sunLight.position.set(160, 260, 120);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 900;
    const d = 140;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Player car & Ghost car
    this.carRig = buildFormulaCar(false);
    this.scene.add(this.carRig.root);

    this.ghostRig = buildFormulaCar(true);
    this.ghostRig.root.visible = false;
    this.scene.add(this.ghostRig.root);

    // Year Map vertical car beacon
    const beaconGeo = new THREE.CylinderGeometry(1.4, 3.2, 160, 12);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0x873033,
      transparent: true,
      opacity: 0.85,
    });
    this.mapBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    this.mapBeacon.visible = false;
    this.scene.add(this.mapBeacon);

    // Tire smoke particle pool
    const smokeGeo = new THREE.SphereGeometry(0.45, 7, 7);
    for (let i = 0; i < 48; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe9e7e6,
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
      this.mapOrbitPitch = THREE.MathUtils.clamp(this.mapOrbitPitch + dy * 0.0055, 0.28, 1.48);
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
        this.mapOrbitZoom = THREE.MathUtils.clamp(this.mapOrbitZoom + e.deltaY * 0.0008, 0.45, 2.0);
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

    this.resetCarToGrid();
    this.applyTheme(this.settings.nightMode);

    // Snap camera nicely to track start
    const sp = sampleTrackAt(track, 0);
    this.camPosSmooth.copy(sp.pos).addScaledVector(sp.tangent, -18).addScaledVector(sp.up, 8);
    this.camLookSmooth.copy(sp.pos).addScaledVector(sp.tangent, 25);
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
    const skyColor = nightMode ? 0x15181d : 0xefeeee;
    const fogDensity = this.yearMapOpen
      ? nightMode
        ? 0.00028
        : 0.00022
      : nightMode
        ? 0.0022
        : 0.00145;
    this.scene.background = new THREE.Color(skyColor);
    this.scene.fog = new THREE.FogExp2(skyColor, fogDensity);

    if (nightMode) {
      this.hemiLight.color.setHex(0x4f5a70);
      this.hemiLight.groundColor.setHex(0x161a20);
      this.hemiLight.intensity = 0.72;
      this.sunLight.color.setHex(0xc9d5f0);
      this.sunLight.intensity = 0.65;
    } else {
      this.hemiLight.color.setHex(0xf6f5f4);
      this.hemiLight.groundColor.setHex(0xcbc8c6);
      this.hemiLight.intensity = 1.2;
      this.sunLight.color.setHex(0xfffaf2);
      this.sunLight.intensity = 1.45;
    }

    if (this.world) {
      (this.world.waterMesh.material as THREE.MeshStandardMaterial).color.setHex(
        nightMode ? 0x0d1219 : 0xdadce0
      );
      this.world.groundMat.color.setHex(nightMode ? 0x1a1e24 : 0xe7e5e4);
      this.world.towerMat.emissive.setHex(nightMode ? 0x2c323c : 0x000000);
      this.world.towerMat.emissiveIntensity = nightMode ? 0.55 : 0;
      this.world.towerAccentMat.emissiveIntensity = nightMode ? 0.75 : 0.1;
      this.world.cableMat.emissiveIntensity = nightMode ? 0.8 : 0.14;
    }

    // Car headlights in night mode
    this.carRig.headlights.forEach((l) => {
      l.intensity = nightMode ? 280 : 0;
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
    this.applyTheme(this.settings.nightMode);
    this.emitHud();
    return this.yearMapOpen;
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

    // Touch controls overlay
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

      // Edge-triggered camera & reset buttons on gamepad
      const b3 = !!pad.buttons[3]?.pressed; // Y/Triangle -> Camera
      const b2 = !!pad.buttons[2]?.pressed; // X/Square -> Reset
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
    mat.color.setHex(this.settings.nightMode ? 0x7b8390 : 0xe4e2e0);
    mat.opacity = 0.42 * intensity;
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
    driftIntensity: number
  ): void {
    if (!this.track) return;
    computeCarWorldTransform(this.track, s, lat, headingOffset, rig.root.position, rig.root.quaternion);

    // Subtle chassis pitch & roll suspension feel
    const pitch = (brake * 0.032 - throttle * 0.018) * (this.settings.reducedMotion ? 0.2 : 1);
    const roll = (-steerAngle * 0.045 - driftIntensity * Math.sign(steerAngle || 1) * 0.025) * (this.settings.reducedMotion ? 0.2 : 1);
    rig.chassisGroup.rotation.x += (pitch - rig.chassisGroup.rotation.x) * 0.18;
    rig.chassisGroup.rotation.z += (roll - rig.chassisGroup.rotation.z) * 0.18;

    // Front wheel steering & spin
    const visualSteer = -steerAngle * 0.42;
    rig.frontLeftPivot.rotation.y = visualSteer;
    rig.frontRightPivot.rotation.y = visualSteer;
    for (const w of rig.wheels) {
      w.rotation.x = wheelSpin;
    }

    // Brake LED glow
    rig.brakeLightMat.emissiveIntensity = brake > 0.1 ? 3.2 : 0.45;
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (!this.track) return;

    // 1. Update simulation based on phase
    if (this.phase === 'countdown') {
      this.countdownElapsed += dt;
      const step = this.countdownElapsed < 0.9 ? 3 : this.countdownElapsed < 1.8 ? 2 : this.countdownElapsed < 2.7 ? 1 : 0;
      if (step !== this.lastCountdownShown) {
        this.lastCountdownShown = step;
        this.audio.playCountdownTone(step === 0);
        this.callbacks.onCountdownStep(step);
      }
      // Allow revving engine playfully on the start grid!
      const input = this.readDrivingInput();
      const targetRpm = 0.18 + input.throttle * 0.7;
      this.car.rpm += (targetRpm - this.car.rpm) * 0.14;
      this.audio.updateTelemetry(this.car.rpm, input.throttle, 0, 0, false);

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
          this.camShake = Math.max(this.camShake, 0.35 + res.railHitIntensity * 0.45);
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
        this.car.driftIntensity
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
            0
          );
        }
      } else {
        this.ghostRig.root.visible = false;
      }

      // Emit rear-tire drift smoke
      if (this.car.driftIntensity > 0.16 && this.car.speed > 10) {
        this.smokeTimer += dt;
        if (this.smokeTimer > 0.032) {
          this.smokeTimer = 0;
          const rearL = new THREE.Vector3(-0.95, 0.15, -1.55).applyMatrix4(this.carRig.root.matrixWorld);
          const rearR = new THREE.Vector3(0.95, 0.15, -1.55).applyMatrix4(this.carRig.root.matrixWorld);
          this.spawnSmoke(rearL, this.car.driftIntensity);
          this.spawnSmoke(rearR, this.car.driftIntensity);
        }
      }

      this.audio.updateTelemetry(
        this.car.rpm,
        this.car.throttle,
        Math.abs(this.car.speed) * 3.6,
        this.car.driftIntensity,
        this.car.onKerb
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
        this.car.gear = Math.min(6, Math.max(1, Math.floor(kmh / 44) + 1));
        this.car.rpm = 0.35 + ((kmh % 46) / 46) * 0.58;
        this.updateCarVisuals(this.carRig, rf.s, rf.lat, rf.yawOff, rf.steer, this.car.wheelSpin, rf.brake, 0.8, 0);
        this.audio.updateTelemetry(this.car.rpm, 0.7, kmh, 0, false);
      }
    }

    this.updateSmoke(dt);

    // Move directional shadow frustum with the car so shadows stay razor sharp across the 5km circuit
    this.sunLight.position.set(
      this.carRig.root.position.x + 110,
      this.carRig.root.position.y + 190,
      this.carRig.root.position.z + 90
    );
    this.sunLight.target.position.copy(this.carRig.root.position);
    this.sunLight.target.updateMatrixWorld();

    // Update Year Map beacon position
    if (this.yearMapOpen) {
      this.mapBeacon.position.set(
        this.carRig.root.position.x,
        this.carRig.root.position.y + 80,
        this.carRig.root.position.z
      );
    }

    // 2. Update Camera
    this.updateCamera(dt);

    // 3. Render Main View + Optional Rear-View Mirror PIP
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
      const mw = Math.min(260, Math.round(w * 0.2));
      const mh = Math.round(mw * 0.34);
      const mx = Math.round((w - mw) * 0.5);
      const my = h - mh - 18;

      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.carRig.root.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.carRig.root.quaternion);
      const rearPos = this.carRig.root.position
        .clone()
        .addScaledVector(up, 1.35)
        .addScaledVector(forward, -0.5);
      const rearLook = rearPos.clone().addScaledVector(forward, -40).addScaledVector(up, 0.4);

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

    // 4. Emit HUD state (~30 Hz for smooth crisp telemetry without DOM thrashing)
    this.hudThrottle += dt;
    if (this.hudThrottle >= 0.032) {
      this.hudThrottle = 0;
      this.emitHud();
    }
  };

  private updateCamera(dt: number): void {
    if (!this.track) return;

    if (this.yearMapOpen) {
      // Interactive 3D orbital Year Circuit Map overview
      if (!this.mapDragging && !this.settings.reducedMotion) {
        this.mapOrbitYaw += dt * 0.09;
      }
      const dist = Math.max(520, this.track.bounds.radius * 2.15) * this.mapOrbitZoom;
      const cx = this.track.bounds.center.x;
      const cz = this.track.bounds.center.z;
      const camX = cx + Math.cos(this.mapOrbitYaw) * Math.cos(this.mapOrbitPitch) * dist;
      const camY = Math.sin(this.mapOrbitPitch) * dist + 40;
      const camZ = cz + Math.sin(this.mapOrbitYaw) * Math.cos(this.mapOrbitPitch) * dist;

      this.camera.fov += (46 - this.camera.fov) * 0.1;
      this.camera.updateProjectionMatrix();
      this.camera.position.lerp(new THREE.Vector3(camX, camY, camZ), 0.14);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(cx, 12, cz);
      return;
    }

    if (this.phase === 'landing' || this.phase === 'prerace') {
      // Cinematic editorial showcase sweeping gently around the car & city skyline
      this.orbitAngle += dt * (this.settings.reducedMotion ? 0.02 : 0.14);
      const sp = sampleTrackAt(this.track, 0);
      const r = this.phase === 'prerace' ? 11.5 : 17.5;
      const angle = this.phase === 'prerace' ? Math.PI + 0.55 + Math.sin(this.orbitAngle) * 0.18 : this.orbitAngle;

      const offsetRight = Math.sin(angle) * r;
      const offsetBack = Math.cos(angle) * r;
      const targetPos = sp.pos
        .clone()
        .addScaledVector(sp.right, offsetRight)
        .addScaledVector(sp.tangent, offsetBack)
        .addScaledVector(sp.up, this.phase === 'prerace' ? 3.2 : 6.4);

      const lookAt = sp.pos
        .clone()
        .addScaledVector(sp.tangent, this.phase === 'prerace' ? 3 : 16)
        .addScaledVector(sp.up, 2.2);

      this.camera.fov += (56 - this.camera.fov) * 0.08;
      this.camera.updateProjectionMatrix();
      this.camera.position.lerp(targetPos, 0.06);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(lookAt);
      return;
    }

    // Active Driving / Countdown / Replay / Finished Cameras
    const carPos = this.carRig.root.position;
    const carQuat = this.carRig.root.quaternion;
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(carQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(carQuat);
    const right = new THREE.Vector3(-1, 0, 0).applyQuaternion(carQuat);

    const speedKmh = Math.abs(this.car.speed) * 3.6;
    const speedRatio = THREE.MathUtils.clamp(speedKmh / 265, 0, 1);

    let targetFov = 61 + speedRatio * 14 + (this.car.drsActive ? 2.5 : 0);
    if (this.settings.reducedMotion) targetFov = 62;

    if (this.phase === 'finished') {
      // Celebratory slow orbit around finished car
      this.orbitAngle += dt * 0.45;
      const desired = carPos
        .clone()
        .add(new THREE.Vector3(Math.cos(this.orbitAngle) * 11, 4.2, Math.sin(this.orbitAngle) * 11));
      this.camera.position.lerp(desired, 0.06);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(carPos.x, carPos.y + 1.0, carPos.z);
      return;
    }

    if (this.cameraMode === 'cockpit') {
      // F1 Broadcast T-Cam directly above the crimson halo
      const desired = carPos.clone().addScaledVector(up, 1.38).addScaledVector(forward, -0.25);
      const look = carPos.clone().addScaledVector(forward, 34).addScaledVector(up, 0.75);
      this.camera.position.copy(desired);
      this.camera.up.copy(up);
      this.camera.lookAt(look);
      targetFov += 4;
    } else if (this.cameraMode === 'bumper') {
      // Low nose-tip sensation of speed
      const desired = carPos.clone().addScaledVector(up, 0.72).addScaledVector(forward, 2.25);
      const look = carPos.clone().addScaledVector(forward, 42).addScaledVector(up, 0.65);
      this.camera.position.copy(desired);
      this.camera.up.copy(up);
      this.camera.lookAt(look);
      targetFov += 6;
    } else {
      // Signature responsive chase camera
      const followDist = 7.4 + speedRatio * 1.45;
      const followHeight = 2.85 + speedRatio * 0.25;
      const lateralLook = this.car.steerAngle * 1.15;

      const desiredPos = carPos
        .clone()
        .addScaledVector(forward, -followDist)
        .addScaledVector(up, followHeight)
        .addScaledVector(right, lateralLook * 0.45);

      const desiredLook = carPos
        .clone()
        .addScaledVector(forward, 18)
        .addScaledVector(up, 1.25)
        .addScaledVector(right, lateralLook * 0.85);

      const smooth = 1 - Math.exp(-12 * dt);
      this.camPosSmooth.lerp(desiredPos, smooth);
      this.camLookSmooth.lerp(desiredLook, 1 - Math.exp(-16 * dt));

      this.camera.position.copy(this.camPosSmooth);
      this.camera.up.lerp(up, 0.14).normalize();
      this.camera.lookAt(this.camLookSmooth);
    }

    // Impact shake + subtle kerb vibration
    if (this.camShake > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.camShake;
      this.camera.position.y += (Math.random() - 0.5) * this.camShake * 0.7;
      this.camShake *= Math.exp(-9 * dt);
    } else if (this.car.onKerb && speedKmh > 40 && !this.settings.reducedMotion) {
      this.camera.position.y += (Math.random() - 0.5) * 0.05;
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
    if (this.world) this.world.dispose();
    this.renderer.dispose();
  }
}
