import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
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
  countdownStep: number;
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

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  active: boolean;
}

interface SmokeParticle {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  rotVel: number;
  maxOpacity: number;
  active: boolean;
}

interface SkidDecal {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  active: boolean;
}

function buildFallbackEnvTexture(renderer: THREE.WebGLRenderer, night: boolean): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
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
        vec3 topC = mix(vec3(0.22, 0.54, 0.86), vec3(0.04, 0.09, 0.22), uNight);
        vec3 horC = mix(vec3(1.0, 0.96, 0.88), vec3(0.14, 0.26, 0.42), uNight);
        vec3 botC = mix(vec3(0.10, 0.46, 0.52), vec3(0.03, 0.08, 0.14), uNight);
        vec3 col = d.y >= 0.0 ? mix(horC, topC, pow(d.y, 0.65)) : mix(horC * 0.72, botC, pow(-d.y, 0.5));
        vec3 sunDir = normalize(vec3(0.62, 0.42, 0.7));
        col += mix(vec3(2.4, 2.2, 1.8), vec3(0.8, 1.3, 2.0), uNight) * pow(max(0.0, dot(d, sunDir)), 28.0);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));
  const rt = pmrem.fromScene(envScene, 0.03);
  domeGeo.dispose();
  domeMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

export class T1RaceEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private usePostProcessing = true;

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

  private smokeTex: THREE.Texture;
  private smokePool: SmokeParticle[] = [];
  private smokeCursor = 0;
  private smokeTimer = 0;
  private brakeSmokeTimer = 0;

  private skidPool: SkidDecal[] = [];
  private skidCursor = 0;
  private skidTimer = 0;

  private sparkPool: Particle[] = [];
  private sparkCursor = 0;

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
    this.audio.setEngineMode(settings.engineMode || 'real');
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
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.domElement.className = 't1-canvas';
    this.container.appendChild(this.renderer.domElement);

    // Selective cinematic post-processing (highlights brake glow, exhaust flames, start lights & night windows without washing clouds)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.14,
      0.42,
      0.93
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Instant fallback PMREM maps + async upgrade to real Nano Banana equirectangular Riviera HDRI!
    this.envDayTex = buildFallbackEnvTexture(this.renderer, false);
    this.envNightTex = buildFallbackEnvTexture(this.renderer, true);
    this.loadPhotorealSkyEnvMap();

    // Sunlit Mediterranean Coastal Lighting
    this.hemiLight = new THREE.HemisphereLight(0x96cef0, 0x1d5b58, 0.94);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4df, 1.85);
    this.sunLight.position.set(140, 185, 158);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 900;
    const d = 140;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00045;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Sculpted T1 F1 Car + Translucent Cyan Ghost Car
    this.carRig = buildFormulaCar(false);
    this.scene.add(this.carRig.root);

    this.ghostRig = buildFormulaCar(true);
    this.ghostRig.root.visible = false;
    this.scene.add(this.ghostRig.root);

    // Year Map vertical car beacon
    const beaconGeo = new THREE.CylinderGeometry(1.5, 3.6, 175, 12);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xea3829, transparent: true, opacity: 0.88 });
    this.mapBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    this.mapBeacon.visible = false;
    this.scene.add(this.mapBeacon);

    // Volumetric Nano Banana billowing tire smoke billboard pool (160 layered curling puffs!)
    this.smokeTex = new THREE.TextureLoader().load('/textures/smoke-puff.png');
    this.smokeTex.colorSpace = THREE.SRGBColorSpace;
    for (let i = 0; i < 160; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.smokeTex,
        color: 0xf1f5f9,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.smokePool.push({
        sprite,
        mat,
        vel: new THREE.Vector3(),
        age: 0,
        life: 1.0,
        startScale: 0.6,
        endScale: 3.6,
        rotVel: 0,
        maxOpacity: 0.5,
        active: false,
      });
    }

    // Dynamic feathered rubber asphalt tire skid decals (soft-ended tread texture -> zero boxy seams!)
    const skidCanvas = document.createElement('canvas');
    skidCanvas.width = 64;
    skidCanvas.height = 128;
    const sctx = skidCanvas.getContext('2d')!;
    const vGrad = sctx.createLinearGradient(0, 0, 0, 128);
    vGrad.addColorStop(0.0, 'rgba(10, 12, 16, 0.0)');
    vGrad.addColorStop(0.22, 'rgba(10, 12, 16, 0.85)');
    vGrad.addColorStop(0.78, 'rgba(10, 12, 16, 0.85)');
    vGrad.addColorStop(1.0, 'rgba(10, 12, 16, 0.0)');
    sctx.fillStyle = vGrad;
    sctx.fillRect(6, 0, 52, 128);
    // Subtle dark outer tire-shoulder rubber striations
    sctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    sctx.fillRect(8, 16, 10, 96);
    sctx.fillRect(46, 16, 10, 96);
    const skidTex = new THREE.CanvasTexture(skidCanvas);
    skidTex.colorSpace = THREE.SRGBColorSpace;

    const skidGeo = new THREE.PlaneGeometry(0.46, 1.0);
    skidGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 160; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: skidTex,
        color: 0x0b0e14,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      });
      const mesh = new THREE.Mesh(skidGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.skidPool.push({ mesh, mat, age: 0, life: 7.5, active: false });
    }

    // Metallic barrier collision sparks pool
    const sparkGeo = new THREE.BoxGeometry(0.07, 0.07, 0.42);
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffb347,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparkPool.push({ mesh, vel: new THREE.Vector3(), age: 0, life: 0.35, active: false });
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

  private loadPhotorealSkyEnvMap(): void {
    new THREE.TextureLoader().load('/textures/sky-day.jpg', (tex) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      const envRT = pmrem.fromEquirectangular(tex);
      const old = this.envDayTex;
      this.envDayTex = envRT.texture;
      if (!this.settings.nightMode) {
        this.scene.environment = this.envDayTex;
      }
      old.dispose();
      tex.dispose();
      pmrem.dispose();
    });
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
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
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

    if (this.phase === 'landing' && this.world) {
      this.positionCarAtLandingHero();
    } else {
      const sp = sampleTrackAt(track, 0);
      this.camPosSmooth.copy(sp.pos).addScaledVector(sp.tangent, -8).addScaledVector(sp.up, 3.2);
      this.camLookSmooth.copy(sp.pos).addScaledVector(sp.tangent, 18).addScaledVector(sp.up, 1.4);
    }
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
    if (partial.engineMode !== undefined) this.audio.setEngineMode(this.settings.engineMode);
    if (partial.musicEnabled !== undefined) this.audio.setMusicEnabled(this.settings.musicEnabled);
    if (partial.nightMode !== undefined) this.applyTheme(this.settings.nightMode);
    if (partial.graphicsQuality !== undefined) this.applyQuality(this.settings.graphicsQuality);
    this.emitHud();
  }

  public applyTheme(nightMode: boolean): void {
    this.settings.nightMode = nightMode;

    const fogColor = nightMode ? 0x0a1524 : 0x8bb8d8;
    const fogDensity = this.yearMapOpen
      ? nightMode
        ? 0.00016
        : 0.0001
      : nightMode
        ? 0.00074
        : 0.00022;

    this.scene.background = new THREE.Color(fogColor);
    this.scene.fog = new THREE.FogExp2(fogColor, fogDensity);
    this.scene.environment = nightMode ? this.envNightTex : this.envDayTex;
    this.renderer.toneMappingExposure = nightMode ? 1.0 : 1.06;
    this.bloomPass.strength = nightMode ? 0.36 : 0.14;

    if (nightMode) {
      this.hemiLight.color.setHex(0x4b6a96);
      this.hemiLight.groundColor.setHex(0x0c1824);
      this.hemiLight.intensity = 0.85;
      this.sunLight.color.setHex(0xa8ccff);
      this.sunLight.intensity = 1.05;
    } else {
      this.hemiLight.color.setHex(0x88ccfa);
      this.hemiLight.groundColor.setHex(0x1f473e);
      this.hemiLight.intensity = 0.88;
      this.sunLight.color.setHex(0xfff1d8);
      this.sunLight.intensity = 2.25;
    }

    if (this.world) {
      this.world.applyNightMode(nightMode);
    }

    this.carRig.headlights.forEach((l) => {
      l.intensity = nightMode ? 380 : 0;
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
      this.usePostProcessing = false;
    } else if (quality === 'high') {
      this.renderer.setPixelRatio(Math.min(2, dpr));
      this.renderer.shadowMap.enabled = true;
      this.usePostProcessing = true;
    } else {
      this.renderer.setPixelRatio(Math.min(1.65, dpr));
      this.renderer.shadowMap.enabled = true;
      this.usePostProcessing = true;
    }
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
  }

  public setPhase(phase: GamePhase): void {
    this.phase = phase;
    if (phase !== 'racing' && phase !== 'countdown') {
      this.audio.setEngineActive(false);
    }
    if (phase === 'landing' && this.track && this.world) {
      this.positionCarAtLandingHero();
    } else if (phase === 'prerace' && this.track) {
      this.resetCarToGrid();
    }
    this.callbacks.onPhaseChange(phase);
    this.emitHud();
  }

  private positionCarAtLandingHero(): void {
    if (!this.track || !this.world) return;
    const sp = this.track.samples[this.world.heroSampleIndex % this.track.samples.length];
    computeCarWorldTransform(
      this.track,
      sp.s,
      0.2,
      -0.06,
      this.carRig.root.position,
      this.carRig.root.quaternion
    );
    const initCam = sp.pos
      .clone()
      .addScaledVector(sp.tangent, 7.6)
      .addScaledVector(sp.right, 4.2)
      .addScaledVector(sp.up, 2.35);
    const initLook = sp.pos.clone().addScaledVector(sp.tangent, -26).addScaledVector(sp.up, 4.2);
    this.camera.position.copy(initCam);
    this.camera.lookAt(initLook);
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
    this.world?.setStartLights(-1);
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
      this.camPosSmooth.copy(sp.pos).addScaledVector(sp.tangent, -5.2).addScaledVector(sp.up, 2.38);
      this.camLookSmooth.copy(sp.pos).addScaledVector(sp.tangent, 15.5).addScaledVector(sp.up, 1.02);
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
    if (this.usePostProcessing) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  private readDrivingInput(): DrivingInput {
    let throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0;
    let brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    let steer = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1;
    let handbrake = this.keys.has('Space');

    if (this.settings.autoThrottle && brake < 0.1) throttle = 1;

    throttle = Math.max(throttle, this.touchInput.throttle);
    brake = Math.max(brake, this.touchInput.brake);
    if (Math.abs(this.touchInput.steer) > 0.05) steer = this.touchInput.steer;
    handbrake = handbrake || this.touchInput.handbrake;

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

  private spawnSmoke(
    worldPos: THREE.Vector3,
    intensity: number,
    wakeVel: THREE.Vector3,
    kind: 'tire' | 'brake' | 'exhaust' = 'tire'
  ): void {
    const p = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.smokePool.length;
    p.active = true;
    p.age = 0;

    const isNight = this.settings.nightMode;
    if (kind === 'exhaust') {
      p.life = 0.42 + Math.random() * 0.22;
      p.startScale = 0.34;
      p.endScale = 1.65 + Math.random() * 0.5;
      p.maxOpacity = 0.28 * intensity;
      p.mat.color.setHex(isNight ? 0x64748b : 0xb8c2cc);
    } else if (kind === 'brake') {
      p.life = 0.72 + Math.random() * 0.38;
      p.startScale = 0.42;
      p.endScale = 2.6 + intensity * 1.1;
      p.maxOpacity = Math.min(0.62, 0.36 + intensity * 0.28);
      p.mat.color.setHex(isNight ? 0x94a3b8 : 0xf4f7fa);
    } else {
      // Rich multi-layered billowing sunlit tire smoke (burnout & drift!)
      p.life = 0.92 + Math.random() * 0.62 + intensity * 0.34;
      p.startScale = 0.56 + intensity * 0.28;
      p.endScale = 3.5 + intensity * 2.3 + Math.random() * 1.1;
      p.maxOpacity = Math.min(0.60, 0.28 + intensity * 0.36);
      const tintDay = Math.random() > 0.3 ? 0xfafcff : 0xeef2f7;
      p.mat.color.setHex(isNight ? 0x94a3b8 : tintDay);
    }

    p.sprite.visible = true;
    p.sprite.position.copy(worldPos);
    p.sprite.position.x += (Math.random() - 0.5) * 0.26;
    p.sprite.position.y += 0.14 + Math.random() * 0.14;
    p.sprite.position.z += (Math.random() - 0.5) * 0.26;
    p.sprite.scale.setScalar(p.startScale);
    p.mat.rotation = Math.random() * Math.PI * 2;
    p.rotVel = (Math.random() - 0.5) * (1.8 + intensity * 1.4);
    p.mat.opacity = 0;

    p.vel
      .copy(wakeVel)
      .add(new THREE.Vector3((Math.random() - 0.5) * 2.6, 0.95 + Math.random() * 1.45 + intensity * 0.6, (Math.random() - 0.5) * 2.6));
  }

  private spawnSkidMark(worldPos: THREE.Vector3, carQuat: THREE.Quaternion, opacity: number, lengthM = 2.0): void {
    const d = this.skidPool[this.skidCursor];
    this.skidCursor = (this.skidCursor + 1) % this.skidPool.length;
    d.active = true;
    d.age = 0;
    d.life = 8.0;
    d.mesh.visible = true;
    d.mesh.position.copy(worldPos);
    d.mesh.position.y += 0.032;
    d.mesh.quaternion.copy(carQuat);
    d.mesh.scale.set(1, 1, lengthM);
    d.mat.opacity = Math.min(0.54, opacity);
  }

  private spawnSparks(worldPos: THREE.Vector3, backDir: THREE.Vector3, sideDir: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      const p = this.sparkPool[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.sparkPool.length;
      p.active = true;
      p.age = 0;
      p.life = 0.22 + Math.random() * 0.22;
      p.mesh.visible = true;
      p.mesh.position.copy(worldPos);
      p.mesh.position.y += 0.28 + Math.random() * 0.3;
      p.vel
        .copy(backDir)
        .multiplyScalar(10 + Math.random() * 16)
        .addScaledVector(sideDir, (Math.random() - 0.3) * 7)
        .add(new THREE.Vector3(0, 2.2 + Math.random() * 4.5, 0));
      p.mesh.lookAt(p.mesh.position.clone().add(p.vel));
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 1.0;
    }
  }

  private updateParticles(dt: number): void {
    const airDrag = Math.exp(-2.3 * dt);
    for (const p of this.smokePool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const prog = p.age / p.life;
      p.vel.x *= airDrag;
      p.vel.z *= airDrag;
      // Warm rubber smoke rises softly as turbulence widens the plume
      p.vel.y = THREE.MathUtils.lerp(p.vel.y, 1.15, Math.min(1, dt * 1.8));
      p.sprite.position.addScaledVector(p.vel, dt);

      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.pow(prog, 0.56));
      p.sprite.scale.setScalar(scale);
      p.mat.rotation += p.rotVel * dt;

      // Silky fade-in (no abrupt popping) + smooth volumetric curl dissipation
      const fadeIn = Math.min(1, prog / 0.11);
      const fadeOut = Math.pow(Math.max(0, 1 - prog), 1.48);
      p.mat.opacity = p.maxOpacity * fadeIn * fadeOut;
    }

    for (const d of this.skidPool) {
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      if (d.age > d.life * 0.72) {
        const t = (d.age - d.life * 0.72) / (d.life * 0.28);
        d.mat.opacity *= Math.max(0, 1 - t * 0.15);
      }
    }

    for (const p of this.sparkPool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const prog = p.age / p.life;
      p.vel.y -= 18 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.lookAt(p.mesh.position.clone().add(p.vel));
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - prog;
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
    longG: number,
    latG: number,
    rpm: number,
    drsOpen: number,
    brakeTemp: number,
    shiftFlash: number,
    onKerb: boolean,
    kerbPhase: number
  ): void {
    if (!this.track) return;
    computeCarWorldTransform(this.track, s, lat, headingOffset, rig.root.position, rig.root.quaternion);

    const motionScale = this.settings.reducedMotion ? 0.2 : 1.0;

    // 4-Corner Suspension Weight Transfer (Pitch dive on carbon braking, squat on MGU-K launch, lateral G body roll!)
    const targetPitch = THREE.MathUtils.clamp(-longG * 0.011, -0.048, 0.055) * motionScale;
    const targetRoll = THREE.MathUtils.clamp(-latG * 0.018, -0.068, 0.068) * motionScale;
    const kerbHeave = onKerb ? Math.sin(kerbPhase) * 0.022 * motionScale : 0;

    rig.chassisGroup.rotation.x += (targetPitch - rig.chassisGroup.rotation.x) * 0.22;
    rig.chassisGroup.rotation.z += (targetRoll - rig.chassisGroup.rotation.z) * 0.22;
    rig.chassisGroup.position.y += (kerbHeave - rig.chassisGroup.position.y) * 0.35;

    // Driver Helmet leans naturally into corners!
    rig.helmetGroup.rotation.z += (THREE.MathUtils.clamp(-latG * 0.09, -0.26, 0.26) - rig.helmetGroup.rotation.z) * 0.16;
    rig.helmetGroup.rotation.y += (THREE.MathUtils.clamp(-steerAngle * 0.22, -0.25, 0.25) - rig.helmetGroup.rotation.y) * 0.16;

    // Animated DRS Rear Wing Flap physically pivots open flat!
    rig.drsFlapPivot.rotation.x = -drsOpen * 0.42;

    // Front wheel steering & spin
    const visualSteer = -steerAngle * 0.44;
    rig.frontLeftPivot.rotation.y = visualSteer;
    rig.frontRightPivot.rotation.y = visualSteer;
    for (const w of rig.wheels) {
      w.rotation.x = wheelSpin;
    }

    // FIA Brake / Rain LED & Glowing Carbon-Ceramic Brake Discs!
    rig.brakeLightMat.emissiveIntensity = brake > 0.1 ? 4.2 : 0.65;
    for (const dm of rig.brakeDiscMats) {
      dm.emissiveIntensity = brakeTemp * 4.5;
    }

    // Exhaust glow + Backfire flame burst on gear shifts!
    if (rig === this.carRig) {
      const targetHot = Math.max(0, (rpm - 0.82) * 5.5) * (0.35 + throttle * 0.65) + shiftFlash * 0.85;
      this.exhaustHot += (targetHot - this.exhaustHot) * 0.22;
      const cCool = new THREE.Color(0x141210);
      const cHot = new THREE.Color(0xff5e1a);
      rig.exhaustGlowMat.color.copy(cCool).lerp(cHot, THREE.MathUtils.clamp(this.exhaustHot, 0, 1));

      if (shiftFlash > 0.12 && !this.settings.reducedMotion) {
        rig.exhaustFlameMesh.visible = true;
        rig.exhaustFlameMesh.scale.set(0.8 + shiftFlash * 0.45, 0.8 + shiftFlash * 0.45, 0.6 + shiftFlash * 0.9);
        rig.exhaustFlameMat.opacity = shiftFlash * 0.92;
      } else {
        rig.exhaustFlameMesh.visible = false;
      }
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (!this.track) return;

    // 1. Simulation step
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
        this.world?.setStartLights(step);
        this.audio.playCountdownTone(step === 0);
        this.callbacks.onCountdownStep(step);
      }
      const input = this.readDrivingInput();
      const targetRpm = 0.18 + input.throttle * 0.78;
      this.car.rpm += (targetRpm - this.car.rpm) * 0.15;
      this.audio.updateTelemetry(this.car.rpm, input.throttle, 0, 0, false, 1);

      // Subtle engine idle rev tremble on the grid
      this.updateCarVisuals(
        this.carRig,
        0,
        0,
        0,
        input.steer * 0.4,
        0,
        input.brake,
        input.throttle,
        input.throttle * 0.4,
        0,
        this.car.rpm,
        0,
        0,
        0,
        false,
        0
      );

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
          this.camShake = Math.max(this.camShake, 0.34 + res.railHitIntensity * 0.46);
          const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.carRig.root.quaternion);
          const right = new THREE.Vector3(-1, 0, 0).applyQuaternion(this.carRig.root.quaternion);
          const contactPos = this.carRig.root.position.clone().addScaledVector(right, res.railHitSide * 1.0);
          this.spawnSparks(contactPos, forward.clone().negate(), right.clone().multiplyScalar(-res.railHitSide), 14);
        }
      }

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
        this.car.longG,
        this.car.latG,
        this.car.rpm,
        this.car.drsOpen,
        this.car.brakeTemp,
        this.car.shiftFlash,
        this.car.onKerb,
        this.car.kerbPhase
      );

      // Live 3D Ghost Car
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
            0.7,
            0,
            gf.steer * 1.5,
            0.65,
            0,
            0,
            0,
            false,
            0
          );
        }
      } else {
        this.ghostRig.root.visible = false;
      }

      // Multi-source Volumetric Tire Smoke & Skid Marks (Launch burnout, drift slip, brake lock-up & exhaust!)
      if (!this.settings.reducedMotion) {
        const speedKmhNow = Math.abs(this.car.speed) * 3.6;
        const forwardW = new THREE.Vector3(0, 0, 1).applyQuaternion(this.carRig.root.quaternion);
        const rightW = new THREE.Vector3(-1, 0, 0).applyQuaternion(this.carRig.root.quaternion);

        // 1. Standing Launch Wheelspin & Hard Cornering / Drift Tire Plumes
        const launchSpin =
          this.car.throttle > 0.65 && speedKmhNow > 4 && speedKmhNow < 82
            ? Math.max(0, 1 - speedKmhNow / 84) * 0.92
            : 0;
        const cornerSlip =
          speedKmhNow > 60 && Math.abs(this.car.latG) > 1.48
            ? THREE.MathUtils.clamp((Math.abs(this.car.latG) - 1.48) / 1.8, 0, 0.78)
            : 0;
        const rearSmokeIntensity = Math.max(this.car.driftIntensity, launchSpin, cornerSlip);

        if (rearSmokeIntensity > 0.1) {
          this.smokeTimer += dt;
          const emitInterval = THREE.MathUtils.lerp(0.036, 0.015, Math.min(1, rearSmokeIntensity));
          if (this.smokeTimer >= emitInterval) {
            this.smokeTimer = 0;
            this.carRig.root.updateMatrixWorld();
            const rearL = new THREE.Vector3(0.94, 0.14, -1.52).applyMatrix4(this.carRig.root.matrixWorld);
            const rearR = new THREE.Vector3(-0.94, 0.14, -1.52).applyMatrix4(this.carRig.root.matrixWorld);
            const wake = forwardW
              .clone()
              .multiplyScalar(-Math.min(11, Math.abs(this.car.speed) * 0.22 + 2.4))
              .addScaledVector(rightW, -this.car.latVel * 0.35);

            // Emit fuller plumes on the heavier loaded tire + twin billowing clouds
            this.spawnSmoke(rearL, rearSmokeIntensity, wake, 'tire');
            this.spawnSmoke(rearR, rearSmokeIntensity, wake, 'tire');
            if (rearSmokeIntensity > 0.55) {
              this.spawnSmoke(rearL, rearSmokeIntensity * 0.82, wake.clone().multiplyScalar(0.65), 'tire');
              this.spawnSmoke(rearR, rearSmokeIntensity * 0.82, wake.clone().multiplyScalar(0.65), 'tire');
            }
          }

          // Drop authentic dark rubber skid marks on asphalt under heavy slip/burnout
          if (rearSmokeIntensity > 0.26) {
            this.skidTimer += dt;
            if (this.skidTimer >= 0.022) {
              this.skidTimer = 0;
              this.carRig.root.updateMatrixWorld();
              const rearL = new THREE.Vector3(0.94, 0.0, -1.52).applyMatrix4(this.carRig.root.matrixWorld);
              const rearR = new THREE.Vector3(-0.94, 0.0, -1.52).applyMatrix4(this.carRig.root.matrixWorld);
              const skidAlpha = THREE.MathUtils.clamp(rearSmokeIntensity * 0.56, 0.16, 0.5);
              const skidLen = THREE.MathUtils.clamp(Math.abs(this.car.speed) * 0.055 + 1.1, 1.5, 4.2);
              this.spawnSkidMark(rearL, this.carRig.root.quaternion, skidAlpha, skidLen);
              this.spawnSkidMark(rearR, this.carRig.root.quaternion, skidAlpha, skidLen);
            }
          }
        }

        // 2. Front-Wheel Heavy Threshold Braking Lock-Up Smoke
        if (this.car.brake > 0.62 && speedKmhNow > 68) {
          this.brakeSmokeTimer += dt;
          if (this.brakeSmokeTimer >= 0.026) {
            this.brakeSmokeTimer = 0;
            this.carRig.root.updateMatrixWorld();
            const frontL = new THREE.Vector3(0.95, 0.14, 1.56).applyMatrix4(this.carRig.root.matrixWorld);
            const frontR = new THREE.Vector3(-0.95, 0.14, 1.56).applyMatrix4(this.carRig.root.matrixWorld);
            const wake = forwardW.clone().multiplyScalar(-Math.min(12, Math.abs(this.car.speed) * 0.25));
            const lockInt = THREE.MathUtils.clamp((speedKmhNow - 60) / 140, 0.35, 0.95);
            this.spawnSmoke(frontL, lockInt, wake, 'brake');
            this.spawnSmoke(frontR, lockInt, wake, 'brake');
          }
        }

        // 3. Exhaust Backfire Vapor Puff on High-RPM Upshifts
        if (this.car.shiftFlash > 0.68) {
          this.carRig.root.updateMatrixWorld();
          const exh = new THREE.Vector3(0, 0.52, -2.18).applyMatrix4(this.carRig.root.matrixWorld);
          const wake = forwardW.clone().multiplyScalar(-12);
          this.spawnSmoke(exh, 0.75, wake, 'exhaust');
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
      if (this.replayPlaybackMs > totalMs) this.replayPlaybackMs = 0;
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
        this.car.gear = Math.min(8, Math.max(1, Math.floor(kmh / 38) + 1));
        this.car.rpm = 0.4 + ((kmh % 40) / 40) * 0.56;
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
          rf.steer * 1.8,
          this.car.rpm,
          kmh > 185 ? 1 : 0,
          rf.brake * 0.8,
          0,
          false,
          0
        );
        this.audio.updateTelemetry(this.car.rpm, 0.72, kmh, 0, false, this.car.gear);
      }
    }

    this.updateParticles(dt);

    // Move sun shadow frustum smoothly with car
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

    // 2. Camera
    this.updateCamera(dt);

    // 3. Animate sky, turquoise bay, and harbor yachts
    this.world?.updateAnimation(now * 0.001, this.camera.position);

    // 4. Render Main Scene (with subtle Bloom post-processing) + Optional Mirror PIP
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);

    if (this.usePostProcessing) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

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
      const rearPos = this.carRig.root.position.clone().addScaledVector(up, 1.38).addScaledVector(forward, -0.45);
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

    // 5. Emit HUD telemetry (~30 Hz)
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
      this.orbitAngle += dt * (this.settings.reducedMotion ? 0.015 : 0.11);
      const isLanding = this.phase === 'landing';
      const sp =
        isLanding && this.world
          ? this.track.samples[this.world.heroSampleIndex % this.track.samples.length]
          : sampleTrackAt(this.track, 0);

      // Dramatic low-angle 3/4 hero shot showcasing deep-crimson F1 car in lower-foreground + towering Monaco skyline & sapphire sea behind!
      const targetPos = isLanding
        ? sp.pos
            .clone()
            .addScaledVector(sp.tangent, 7.4 + Math.sin(this.orbitAngle * 0.65) * 1.4)
            .addScaledVector(sp.right, 3.8 + Math.cos(this.orbitAngle * 0.5) * 1.5)
            .addScaledVector(sp.up, 2.15 + Math.sin(this.orbitAngle * 0.45) * 0.35)
        : sp.pos
            .clone()
            .addScaledVector(sp.tangent, -6.8 + Math.sin(this.orbitAngle) * 1.6)
            .addScaledVector(sp.right, 3.4 + Math.cos(this.orbitAngle) * 1.6)
            .addScaledVector(sp.up, 2.45);

      const lookAt = isLanding
        ? sp.pos.clone().addScaledVector(sp.tangent, -18).addScaledVector(sp.up, 3.4)
        : sp.pos.clone().addScaledVector(sp.tangent, 6).addScaledVector(sp.up, 1.3);

      this.camera.fov += ((isLanding ? 48 : 52) - this.camera.fov) * 0.08;
      this.camera.updateProjectionMatrix();
      this.camera.position.lerp(targetPos, 0.06);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(lookAt);
      return;
    }

    const carPos = this.carRig.root.position;
    const carQuat = this.carRig.root.quaternion;
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(carQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(carQuat);
    const right = new THREE.Vector3(-1, 0, 0).applyQuaternion(carQuat);

    const speedKmh = Math.abs(this.car.speed) * 3.6;
    const speedRatio = THREE.MathUtils.clamp(speedKmh / 315, 0, 1);

    let targetFov = 62 + speedRatio * 20 + (this.car.drsActive ? 3.5 : 0);
    if (this.settings.reducedMotion) targetFov = 62;

    if (this.phase === 'finished') {
      this.orbitAngle += dt * 0.4;
      const desired = carPos
        .clone()
        .add(new THREE.Vector3(Math.cos(this.orbitAngle) * 8.2, 3.0, Math.sin(this.orbitAngle) * 8.2));
      this.camera.position.lerp(desired, 0.06);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(carPos.x, carPos.y + 0.95, carPos.z);
      return;
    }

    if (this.cameraMode === 'cockpit') {
      const desired = carPos.clone().addScaledVector(up, 1.36).addScaledVector(forward, -0.22);
      const look = carPos.clone().addScaledVector(forward, 38).addScaledVector(up, 0.72);
      this.camera.position.copy(desired);
      this.camera.up.copy(up);
      this.camera.lookAt(look);
      targetFov += 4;
    } else if (this.cameraMode === 'bumper') {
      const desired = carPos.clone().addScaledVector(up, 0.7).addScaledVector(forward, 2.32);
      const look = carPos.clone().addScaledVector(forward, 46).addScaledVector(up, 0.65);
      this.camera.position.copy(desired);
      this.camera.up.copy(up);
      this.camera.lookAt(look);
      targetFov += 6;
    } else {
      // Dynamic G-force Chase Camera (pulls back on acceleration, leans in on carbon braking, swings into corners!)
      const gPull = THREE.MathUtils.clamp(this.car.longG * 0.14, -0.45, 0.55);
      const followDist = 5.15 + speedRatio * 1.15 + gPull;
      const followHeight = 2.38 + speedRatio * 0.18;
      const cornerSwing = (this.car.steerAngle * 0.85 + this.car.latG * 0.18) * (this.settings.reducedMotion ? 0.3 : 1);

      const desiredPos = carPos
        .clone()
        .addScaledVector(forward, -followDist)
        .addScaledVector(up, followHeight)
        .addScaledVector(right, cornerSwing * 0.42);

      const desiredLook = carPos
        .clone()
        .addScaledVector(forward, 16)
        .addScaledVector(up, 1.02)
        .addScaledVector(right, cornerSwing * 0.75);

      const smooth = 1 - Math.exp(-13 * dt);
      this.camPosSmooth.lerp(desiredPos, smooth);
      this.camLookSmooth.lerp(desiredLook, 1 - Math.exp(-17 * dt));

      this.camera.position.copy(this.camPosSmooth);
      this.camera.up.lerp(up, 0.14).normalize();
      this.camera.lookAt(this.camLookSmooth);
    }

    // Impact shake, kerb vibration & subtle 240+ km/h tarmac sensation
    if (this.camShake > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.camShake;
      this.camera.position.y += (Math.random() - 0.5) * this.camShake * 0.7;
      this.camShake *= Math.exp(-9 * dt);
    } else if (!this.settings.reducedMotion) {
      if (this.car.onKerb && speedKmh > 40) {
        this.camera.position.y += (Math.random() - 0.5) * 0.055;
      } else if (speedKmh > 220) {
        const vib = ((speedKmh - 220) / 100) * 0.014;
        this.camera.position.y += (Math.random() - 0.5) * vib;
      }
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
    this.world?.dispose();
    this.smokeTex.dispose();
    this.envDayTex.dispose();
    this.envNightTex.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
