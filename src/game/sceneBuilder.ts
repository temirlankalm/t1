import * as THREE from 'three';
import { TrackData } from '../types';

export interface BuiltCircuitWorld {
  group: THREE.Group;
  heroSampleIndex: number;
  skyUniforms: {
    uNight: { value: number };
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
  };
  waterUniforms: {
    uNight: { value: number };
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
  };
  startLightMats: THREE.MeshBasicMaterial[];
  updateAnimation: (timeSec: number, carPos: THREE.Vector3) => void;
  applyNightMode: (night: boolean) => void;
  setStartLights: (step: number) => void;
  dispose: () => void;
}

function loadRepeatTexture(url: string, repeatX = 1, repeatY = 1): THREE.Texture {
  const tex = new THREE.TextureLoader().load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Zero-seam 360° Photorealistic Riviera Sky Dome using SphereGeometry's native vUv
 * (eliminates atan() mipmap seam artifacts!) + smooth starry night sky transition.
 */
function createPhotorealSkyDome(sunDir: THREE.Vector3) {
  const dayTex = new THREE.TextureLoader().load('/textures/sky-day.jpg');
  dayTex.colorSpace = THREE.SRGBColorSpace;
  dayTex.wrapS = THREE.RepeatWrapping;
  dayTex.wrapT = THREE.ClampToEdgeWrapping;
  dayTex.generateMipmaps = true;

  const uniforms = {
    uDayTex: { value: dayTex },
    uNight: { value: 0 },
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
  };

  const geo = new THREE.SphereGeometry(3200, 56, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldDir;
      void main() {
        vUv = uv;
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDayTex;
      uniform float uNight;
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        vec2 skyUv = vec2(vUv.x + uTime * 0.00035, clamp(vUv.y, 0.02, 0.98));

        // Sample photorealistic Nano Banana Riviera sky panorama (linearized via SRGBColorSpace)
        vec3 daySky = texture2D(uDayTex, skyUv).rgb;
        // Crisp sunlit Mediterranean azure enhancement so sky behind skyscrapers glows sunlit blue, never overcast grey
        float elevDay = clamp(dir.y, 0.0, 1.0);
        vec3 rivieraBlue = mix(vec3(0.24, 0.50, 0.78), vec3(0.06, 0.25, 0.62), pow(elevDay, 0.55));
        float luma = dot(daySky, vec3(0.2126, 0.7152, 0.0722));
        daySky = mix(vec3(luma), daySky, 1.28);
        // Preserve bright sunlit cumulus clouds while enriching blue sky gaps
        float cloudMask = smoothstep(0.45, 0.85, luma);
        daySky = mix(mix(daySky, rivieraBlue, 0.44), daySky * vec3(1.06, 1.03, 0.99), cloudMask);
        // Clean azure-gold coastal horizon band
        float horBand = smoothstep(0.12, -0.02, dir.y);
        daySky = mix(daySky, vec3(0.30, 0.55, 0.78), horBand * 0.45);

        // Starry Mediterranean coastal night sky (linear space)
        float elev = clamp(dir.y, 0.0, 1.0);
        vec3 nightHorizon = vec3(0.012, 0.026, 0.058);
        vec3 nightMid = vec3(0.004, 0.011, 0.028);
        vec3 nightZenith = vec3(0.001, 0.004, 0.012);
        vec3 nightSky = mix(nightHorizon, nightMid, smoothstep(0.0, 0.25, elev));
        nightSky = mix(nightSky, nightZenith, smoothstep(0.22, 0.85, elev));

        float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
        nightSky += vec3(0.16, 0.34, 0.65) * (pow(sunDot, 28.0) * 0.16 + pow(sunDot, 260.0) * 0.55);

        if (uNight > 0.05 && dir.y > 0.08) {
          vec2 starGrid = floor(dir.xz / (dir.y + 0.22) * 220.0);
          float s = hash(starGrid);
          if (s > 0.9964) {
            float twinkle = 0.65 + 0.35 * sin(uTime * 2.4 + s * 100.0);
            nightSky += vec3(0.85, 0.92, 1.0) * twinkle * smoothstep(0.08, 0.3, dir.y);
          }
        }

        vec3 col = mix(daySky, nightSky, uNight);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, uniforms, geo, mat, dayTex };
}

/**
 * Photorealistic Mediterranean Côte d'Azur Ocean Shader written in TRUE LINEAR COLOR SPACE
 * (correctly calibrated for Three.js OutputPass + ACESFilmicToneMapping — rich sapphire & turquoise, never milky white!).
 */
function createOceanMesh(center: THREE.Vector3, radius: number, sunDir: THREE.Vector3) {
  const uniforms = {
    uNight: { value: 0 },
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
  };

  const geo = new THREE.PlaneGeometry(radius * 10, radius * 10, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;

      float waveHeight(vec2 p, float t) {
        float w = 0.0;
        w += sin(p.x * 0.085 + t * 1.1 + cos(p.y * 0.055)) * 0.42;
        w += sin(p.y * 0.13 - t * 0.85 + p.x * 0.045) * 0.30;
        w += sin((p.x - p.y * 0.8) * 0.24 + t * 1.55) * 0.16;
        w += cos((p.x * 1.3 + p.y) * 0.42 - t * 1.95) * 0.09;
        w += sin((p.x * 0.7 - p.y * 1.6) * 0.78 + t * 2.4) * 0.04;
        return w;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float eps = 0.38;
        float hC = waveHeight(p, uTime);
        float hX = waveHeight(p + vec2(eps, 0.0), uTime);
        float hZ = waveHeight(p + vec2(0.0, eps), uTime);
        vec3 N = normalize(vec3((hC - hX) * 1.65, 1.05, (hC - hZ) * 1.65));

        vec3 V = normalize(cameraPosition - vWorldPos);
        // Controlled grazing Fresnel so shallow camera angles still reveal deep Mediterranean sapphire!
        float ndv = max(dot(N, V), 0.0);
        float fresnel = pow(1.0 - ndv, 4.2) * 0.56 + 0.06;

        // TRUE LINEAR-SPACE Côte d'Azur Palette (OutputPass applies sRGB encoding!)
        vec3 deepDay = vec3(0.004, 0.065, 0.145);     // Deep Monaco cobalt sapphire
        vec3 midDay = vec3(0.008, 0.175, 0.255);      // Rich Mediterranean cerulean-teal
        vec3 crestDay = vec3(0.018, 0.285, 0.335);    // Sunlit turquoise wave crests
        vec3 skyRefDay = vec3(0.11, 0.31, 0.54);      // Crisp azure sky reflection

        vec3 deepNight = vec3(0.002, 0.008, 0.022);
        vec3 midNight = vec3(0.004, 0.018, 0.042);
        vec3 crestNight = vec3(0.008, 0.032, 0.062);
        vec3 skyRefNight = vec3(0.012, 0.032, 0.068);

        float waveMix = clamp(hC * 0.55 + 0.5, 0.0, 1.0);
        vec3 waterDay = mix(deepDay, midDay, smoothstep(0.15, 0.75, waveMix));
        waterDay = mix(waterDay, crestDay, smoothstep(0.68, 0.98, waveMix));

        vec3 waterNight = mix(deepNight, midNight, smoothstep(0.15, 0.75, waveMix));
        waterNight = mix(waterNight, crestNight, smoothstep(0.68, 0.98, waveMix));

        vec3 baseCol = mix(waterDay, waterNight, uNight);
        vec3 col = mix(baseCol, mix(skyRefDay, skyRefNight, uNight), fresnel);

        // Sparkling Mediterranean sun glitter path across wave ripples
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        float specTight = pow(max(dot(N, H), 0.0), 220.0) * 1.45;
        float specBroad = pow(max(dot(N, H), 0.0), 34.0) * 0.14;
        vec3 specCol = mix(vec3(1.0, 0.92, 0.76), vec3(0.28, 0.58, 0.95), uNight);
        col += specCol * (specTight + specBroad);

        // Gentle linear atmospheric horizon haze matching the Riviera sky horizon
        float dist = length(cameraPosition - vWorldPos);
        float fogAmt = 1.0 - exp(-pow(dist * mix(0.00024, 0.00048, uNight), 1.6));
        vec3 horizonCol = mix(vec3(0.26, 0.48, 0.68), vec3(0.008, 0.02, 0.046), uNight);
        col = mix(col, horizonCol, clamp(fogAmt, 0.0, 0.92));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(center.x, 0, center.z);
  return { mesh, uniforms, geo, mat };
}

function createStartFinishTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const cols = 16;
  const rows = 4;
  const cw = 512 / cols;
  const ch = 128 / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? '#f1f5f9' : '#14171d';
      ctx.fillRect(col * cw, r * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Sleek luxury dark-carbon & brushed-titanium FIA overhead gantry fascia (replaces harsh yellow banner!).
 */
function createGantrySignTexture(title: string, subtitle: string, kind: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 180;
  const ctx = c.getContext('2d')!;

  // Matte dark carbon steel fascia
  ctx.fillStyle = '#0d131c';
  ctx.fillRect(0, 0, 1024, 180);

  // Subtle architectural precision border + crimson accent bar
  const accent = kind === 'bridge' ? '#38bdf8' : '#e5281e';
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 1024, 9);
  ctx.fillRect(0, 171, 1024, 9);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 54px "Space Grotesk", "Inter", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title.toUpperCase(), 512, 74);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 28px "JetBrains Mono", monospace';
  ctx.fillText(subtitle.toUpperCase(), 512, 132);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 6;
  return tex;
}

function createChevronTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0d131c';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#f59e0b';
  for (let x = 24; x < 230; x += 68) {
    ctx.beginPath();
    ctx.moveTo(x, 18);
    ctx.lineTo(x + 30, 18);
    ctx.lineTo(x + 54, 64);
    ctx.lineTo(x + 30, 110);
    ctx.lineTo(x, 110);
    ctx.lineTo(x + 24, 64);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildTrackRibbonGeometry(
  track: TrackData,
  innerOffset: number,
  outerOffset: number,
  yOffset: number,
  uvRepeatLength: number,
  onlyCondition?: (sampleIdx: number) => boolean
): THREE.BufferGeometry {
  const samples = track.samples;
  const N = samples.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= N; i++) {
    const sp = samples[i % N];
    const sDist = i === N ? track.totalLength : sp.s;
    const vCoord = sDist / uvRepeatLength;

    const pL = sp.pos.clone().addScaledVector(sp.right, innerOffset).addScaledVector(sp.up, yOffset);
    const pR = sp.pos.clone().addScaledVector(sp.right, outerOffset).addScaledVector(sp.up, yOffset);

    positions.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z);
    normals.push(sp.up.x, sp.up.y, sp.up.z, sp.up.x, sp.up.y, sp.up.z);
    uvs.push(0, vCoord, 1, vCoord);
  }

  for (let i = 0; i < N; i++) {
    if (onlyCondition && !onlyCondition(i)) continue;
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function buildVerticalRibbonGeometry(
  track: TrackData,
  lateralOffset: number,
  yBottom: number,
  yTop: number,
  uvRepeatLength = 16
): THREE.BufferGeometry {
  const samples = track.samples;
  const N = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= N; i++) {
    const sp = samples[i % N];
    const sDist = i === N ? track.totalLength : sp.s;
    const u = sDist / uvRepeatLength;

    const pB = sp.pos.clone().addScaledVector(sp.right, lateralOffset).addScaledVector(sp.up, yBottom);
    const pT = sp.pos.clone().addScaledVector(sp.right, lateralOffset).addScaledVector(sp.up, yTop);
    positions.push(pB.x, pB.y, pB.z, pT.x, pT.y, pT.z);
    uvs.push(u, 0, u, 1);
  }

  for (let i = 0; i < N; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * World-space UV-scaled building batch builder so every skyscraper wall has crisp,
 * unstretched photorealistic floor & window proportions in only 3 draw calls!
 */
class BuildingBatchBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private indices: number[] = [];
  private vertexCount = 0;

  public addBox(
    cx: number,
    baseY: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    yaw: number,
    tileMeters = 20
  ): void {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    const tx = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * cosY + lz * sinY,
      baseY + ly,
      cz - lx * sinY + lz * cosY,
    ];
    const tn = (nx: number, ny: number, nz: number): [number, number, number] => [
      nx * cosY + nz * sinY,
      ny,
      -nx * sinY + nz * cosY,
    ];

    const pushQuad = (
      p0: [number, number, number],
      p1: [number, number, number],
      p2: [number, number, number],
      p3: [number, number, number],
      n: [number, number, number],
      uMax: number,
      vMax: number
    ) => {
      const i0 = this.vertexCount;
      this.positions.push(...p0, ...p1, ...p2, ...p3);
      this.normals.push(...n, ...n, ...n, ...n);
      this.uvs.push(0, 0, uMax, 0, uMax, vMax, 0, vMax);
      this.indices.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
      this.vertexCount += 4;
    };

    const uW = Math.max(0.5, w / tileMeters);
    const uD = Math.max(0.5, d / tileMeters);
    const vH = Math.max(0.5, h / tileMeters);

    pushQuad(tx(-hw, 0, hd), tx(hw, 0, hd), tx(hw, h, hd), tx(-hw, h, hd), tn(0, 0, 1), uW, vH);
    pushQuad(tx(hw, 0, -hd), tx(-hw, 0, -hd), tx(-hw, h, -hd), tx(hw, h, -hd), tn(0, 0, -1), uW, vH);
    pushQuad(tx(hw, 0, hd), tx(hw, 0, -hd), tx(hw, h, -hd), tx(hw, h, hd), tn(1, 0, 0), uD, vH);
    pushQuad(tx(-hw, 0, -hd), tx(-hw, 0, hd), tx(-hw, h, hd), tx(-hw, h, -hd), tn(-1, 0, 0), uD, vH);
  }

  public build(): THREE.BufferGeometry | null {
    if (this.vertexCount === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setIndex(this.indices);
    return geo;
  }
}

/**
 * Rich Mediterranean Riviera Coastal Mountain Range with sunlit olive-pine slopes & limestone cliffs!
 */
function buildCoastalHillsRing(
  center: THREE.Vector3,
  ringRadius: number,
  maxPeakH: number,
  colorHex: number,
  seedOffset: number,
  cliffTex: THREE.Texture
): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial } {
  const segs = 140;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = center.x + Math.cos(a) * ringRadius;
    const z = center.z + Math.sin(a) * ringRadius;
    const h =
      maxPeakH *
      (0.24 +
        0.34 * Math.abs(Math.sin(a * 3.0 + seedOffset)) +
        0.24 * Math.abs(Math.cos(a * 7.0 - seedOffset * 1.4)) +
        0.16 * Math.abs(Math.sin(a * 11.0 + seedOffset * 2.3)));
    const innerR = ringRadius - 260;
    const ix = center.x + Math.cos(a) * innerR;
    const iz = center.z + Math.sin(a) * innerR;
    const u = (i / segs) * 26;
    const vTop = Math.max(0.8, h / 125);
    positions.push(ix, -10, iz, x, Math.max(24, h), z);
    uvs.push(u, 0, u, vTop);
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    map: cliffTex,
    bumpMap: cliffTex,
    bumpScale: 0.16,
    roughness: 0.94,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  return { mesh, geo, mat };
}

function createPalmBarkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#6f5a44';
  ctx.fillRect(0, 0, 128, 512);
  for (let y = 0; y < 512; y += 14) {
    ctx.fillStyle = y % 28 === 0 ? '#554332' : '#7f6951';
    ctx.fillRect(0, y, 128, 6);
    ctx.fillStyle = 'rgba(30, 22, 14, 0.42)';
    ctx.fillRect(0, y + 6, 128, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds an organic curved Mediterranean Riviera palm tree with ringed trunk & 13 arched feathered fronds!
 */
function buildPalmTreeParts(): { trunkGeo: THREE.BufferGeometry; canopyGeo: THREE.BufferGeometry } {
  // Gently curved slender coastal palm trunk
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.24, 3.2, 0.1),
    new THREE.Vector3(0.46, 6.6, 0.18),
    new THREE.Vector3(0.32, 9.6, 0.08),
  ]);
  const trunkGeo = new THREE.TubeGeometry(trunkCurve, 12, 0.24, 8, false);
  // Taper trunk slightly from base (0.31) to crown (0.15)
  {
    const pos = trunkGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = THREE.MathUtils.clamp(y / 9.6, 0, 1);
      const center = trunkCurve.getPoint(t);
      const scale = THREE.MathUtils.lerp(1.26, 0.62, t);
      pos.setX(i, center.x + (pos.getX(i) - center.x) * scale);
      pos.setZ(i, center.z + (pos.getZ(i) - center.z) * scale);
    }
    pos.needsUpdate = true;
    trunkGeo.computeVertexNormals();
  }

  // 13 gracefully arched multi-segment feathered palm fronds radiating from the crown
  const frondGeos: THREE.BufferGeometry[] = [];
  const crownX = 0.32;
  const crownY = 9.5;
  const crownZ = 0.08;
  const frondCount = 13;

  for (let i = 0; i < frondCount; i++) {
    const tier = i < 5 ? 0 : 1; // upper upright crown + lower drooping outer ring
    const angle = (i / frondCount) * Math.PI * 2 + tier * 0.35;
    const len = tier === 0 ? 4.2 : 5.1;
    const width = tier === 0 ? 1.55 : 1.85;
    const archH = tier === 0 ? 1.35 : 0.72;
    const tipDrop = tier === 0 ? -0.3 : -1.55;

    const g = new THREE.PlaneGeometry(width, len, 2, 6);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const lx = p.getX(k);
      const ly = p.getY(k); // -len/2 (base) .. +len/2 (tip)
      const u = (ly + len * 0.5) / len; // 0 at stem base -> 1 at frond tip
      const zOut = u * len;
      const yArc = Math.sin(u * Math.PI * 0.72) * archH + Math.pow(u, 2.2) * tipDrop;
      // Gentle V-fold along center spine of each palm frond
      const vFold = -Math.abs(lx) * 0.24;
      p.setXYZ(k, lx, yArc + vFold, zOut);
    }
    p.needsUpdate = true;
    g.computeVertexNormals();
    g.rotateY(angle);
    g.translate(crownX, crownY, crownZ);
    frondGeos.push(g);
  }

  let totalV = 0;
  let totalI = 0;
  for (const g of frondGeos) {
    totalV += g.attributes.position.count;
    totalI += g.index ? g.index.count : 0;
  }
  const mergedPos = new Float32Array(totalV * 3);
  const mergedNorm = new Float32Array(totalV * 3);
  const mergedUv = new Float32Array(totalV * 2);
  const mergedIdx = new Uint32Array(totalI);
  let vOff = 0;
  let iOff = 0;
  for (const g of frondGeos) {
    mergedPos.set(g.attributes.position.array as Float32Array, vOff * 3);
    mergedNorm.set(g.attributes.normal.array as Float32Array, vOff * 3);
    mergedUv.set(g.attributes.uv.array as Float32Array, vOff * 2);
    const idx = g.index!.array;
    for (let k = 0; k < idx.length; k++) mergedIdx[iOff + k] = idx[k] + vOff;
    iOff += idx.length;
    vOff += g.attributes.position.count;
    g.dispose();
  }

  const canopyGeo = new THREE.BufferGeometry();
  canopyGeo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  canopyGeo.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
  canopyGeo.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
  canopyGeo.setIndex(new THREE.BufferAttribute(mergedIdx, 1));
  return { trunkGeo, canopyGeo };
}

function buildSuperYacht(hullMat: THREE.Material, glassMat: THREE.Material, deckMat: THREE.Material): THREE.Group {
  const yacht = new THREE.Group();

  const hull = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.4, 22), hullMat);
  hull.position.set(0, 1.0, 0);
  yacht.add(hull);

  const bow = new THREE.Mesh(new THREE.ConeGeometry(3.8, 8.5, 4), hullMat);
  bow.rotation.x = Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.scale.set(1.0, 1.0, 0.52);
  bow.position.set(0, 1.25, 13.8);
  yacht.add(bow);

  const deck1 = new THREE.Mesh(new THREE.BoxGeometry(4.8, 1.9, 13.5), hullMat);
  deck1.position.set(0, 3.0, -1.2);
  yacht.add(deck1);

  const glassBand1 = new THREE.Mesh(new THREE.BoxGeometry(4.94, 0.88, 11.4), glassMat);
  glassBand1.position.set(0, 3.05, -0.8);
  yacht.add(glassBand1);

  const deck2 = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.65, 8.5), hullMat);
  deck2.position.set(0, 4.7, -1.8);
  yacht.add(deck2);

  const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(3.92, 0.82, 6.2), glassMat);
  bridgeGlass.position.set(0, 4.8, -0.8);
  yacht.add(bridgeGlass);

  const aft = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.2, 5.2), deckMat);
  aft.position.set(0, 2.35, -8.4);
  yacht.add(aft);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.22, 3.8, 6), hullMat);
  mast.position.set(0, 7.0, -2.0);
  yacht.add(mast);

  return yacht;
}

/**
 * Picks the single most photogenic city-boulevard spot on the circuit for the Landing hero showcase:
 * - On land (not a bridge)
 * - Far from any overhead gantry
 * - Surrounded by tall real GitHub commit skyscrapers!
 */
function findScenicHeroSampleIndex(track: TrackData): number {
  const N = track.samples.length;
  const gantryIndices = track.gantries.map((g) => g.sampleIndex % N);

  const distToNearestGantry = (idx: number): number => {
    let minD = N;
    for (const gIdx of gantryIndices) {
      const d = Math.min(Math.abs(idx - gIdx), N - Math.abs(idx - gIdx));
      if (d < minD) minD = d;
    }
    return minD;
  };

  let bestIdx = Math.floor(N * 0.35);
  let bestScore = -1;

  for (let i = 0; i < N; i += 4) {
    const sp = track.samples[i];
    if (sp.isBridge) continue;
    const prev = track.samples[(i - 10 + N) % N];
    const next = track.samples[(i + 18) % N];
    if (prev.isBridge || next.isBridge) continue;

    // Must be cleanly clear of any overhead gantry sign!
    const gDist = distToNearestGantry(i);
    if (gDist < 26) continue;

    // Score by tall skyline density ahead & straightish boulevard geometry
    let skylineScore = 0;
    for (const tw of track.towers) {
      const dx = tw.pos.x - sp.pos.x;
      const dz = tw.pos.z - sp.pos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < 150 * 150) {
        skylineScore += tw.height * (1 - Math.sqrt(distSq) / 160);
      }
    }
    const straightBonus = Math.max(0, 1 - Math.abs(sp.curvature) * 160) * 60;
    const score = skylineScore + straightBonus;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function buildCircuitWorld(track: TrackData, nightMode: boolean): BuiltCircuitWorld {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const sunDir = new THREE.Vector3(0.62, 0.36, 0.7).normalize();

  const halfW = track.roadWidth * 0.5;
  const apronW = 2.6;
  const heroSampleIndex = findScenicHeroSampleIndex(track);

  // 1. Zero-Seam Photorealistic Nano Banana 360° Sky Dome
  const sky = createPhotorealSkyDome(sunDir);
  group.add(sky.mesh);
  disposables.push(sky.geo, sky.mat, sky.dayTex);

  // 2. Linear-Space Photorealistic Côte d'Azur Sapphire-Turquoise Ocean
  const ocean = createOceanMesh(track.bounds.center, track.bounds.radius, sunDir);
  group.add(ocean.mesh);
  disposables.push(ocean.geo, ocean.mat);

  // 3. Sunlit Mediterranean Riviera Coastal Hills & Distant Alpine Silhouettes (Nano Banana Cliff PBR!)
  const cliffTex = loadRepeatTexture('/textures/coastal-cliff.jpg', 1, 1);
  const cliffIslandTex = loadRepeatTexture('/textures/coastal-cliff.jpg', 5, 5);
  const quayStoneTex = loadRepeatTexture('/textures/quay-stone.jpg', 12, 12);
  const viaductStoneTex = loadRepeatTexture('/textures/quay-stone.jpg', 4, 1);
  const carbonWeaveTex = loadRepeatTexture('/textures/carbon-weave.jpg', 3, 3);
  disposables.push(cliffTex, cliffIslandTex, quayStoneTex, viaductStoneTex, carbonWeaveTex);

  const mtnNear = buildCoastalHillsRing(
    track.bounds.center,
    Math.max(1350, track.bounds.radius * 2.15),
    230,
    nightMode ? 0x1a2c3e : 0xcbd5ce,
    1.1,
    cliffTex
  );
  const mtnFar = buildCoastalHillsRing(
    track.bounds.center,
    Math.max(1950, track.bounds.radius * 2.95),
    380,
    nightMode ? 0x122030 : 0xa5bac2,
    3.7,
    cliffTex
  );
  group.add(mtnFar.mesh, mtnNear.mesh);
  disposables.push(mtnNear.geo, mtnNear.mat, mtnFar.geo, mtnFar.mat);
  const mountainMats = [mtnNear.mat, mtnFar.mat];

  // 4. Sculpted Monaco Coastal Promenade Terraces (Nano Banana Travertine Stone Quay + Riviera Cliff Terrain!)
  const landMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x1b2e2c : 0xbec9bc,
    map: cliffIslandTex,
    bumpMap: cliffIslandTex,
    bumpScale: 0.12,
    roughness: 0.9,
    metalness: 0.02,
  });
  const promenadeMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x263445 : 0xd6cfc2,
    map: quayStoneTex,
    bumpMap: quayStoneTex,
    bumpScale: 0.06,
    roughness: 0.84,
    metalness: 0.03,
  });
  disposables.push(landMat, promenadeMat);

  const islandGeo = new THREE.CylinderGeometry(64, 78, 5.2, 16);
  const quayGeo = new THREE.CylinderGeometry(54, 58, 3.6, 16);
  const islandList: Array<{ x: number; y: number; z: number; sx: number; sz: number }> = [];
  for (let i = 0; i < track.samples.length; i += 14) {
    const sp = track.samples[i];
    if (sp.isBridge) continue;
    const prevSp = track.samples[(i - 10 + track.samples.length) % track.samples.length];
    const nextSp = track.samples[(i + 10) % track.samples.length];
    if (prevSp.isBridge || nextSp.isBridge) continue;
    islandList.push({
      x: sp.pos.x,
      y: Math.min(sp.pos.y - 3.3, 1.9),
      z: sp.pos.z,
      sx: 1.18 + (i % 3) * 0.2,
      sz: 1.18 + ((i + 1) % 3) * 0.2,
    });
  }
  if (islandList.length > 0) {
    const islandInst = new THREE.InstancedMesh(islandGeo, landMat, islandList.length);
    const quayInst = new THREE.InstancedMesh(quayGeo, promenadeMat, islandList.length);
    islandInst.receiveShadow = true;
    quayInst.receiveShadow = true;
    const dObj = new THREE.Object3D();
    islandList.forEach((p, idx) => {
      dObj.position.set(p.x, p.y - 0.5, p.z);
      dObj.scale.set(p.sx, 1, p.sz);
      dObj.rotation.set(0, idx * 0.55, 0);
      dObj.updateMatrix();
      islandInst.setMatrixAt(idx, dObj.matrix);

      dObj.position.set(p.x, p.y + 0.55, p.z);
      dObj.scale.set(p.sx * 0.92, 1, p.sz * 0.92);
      dObj.updateMatrix();
      quayInst.setMatrixAt(idx, dObj.matrix);
    });
    islandInst.instanceMatrix.needsUpdate = true;
    quayInst.instanceMatrix.needsUpdate = true;
    group.add(islandInst, quayInst);
    disposables.push(islandGeo, quayGeo);
  }

  // 5. Photorealistic Nano Banana F1 Racing Asphalt
  const asphaltTex = loadRepeatTexture('/textures/road-asphalt.jpg', 1, 1);
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    bumpMap: asphaltTex,
    bumpScale: 0.045,
    roughness: 0.74,
    metalness: 0.06,
  });
  const roadGeo = buildTrackRibbonGeometry(track, -halfW, halfW, 0, 20);
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);
  disposables.push(asphaltTex, roadMat, roadGeo);

  // Start/Finish checkered line
  const startTex = createStartFinishTexture();
  const startMat = new THREE.MeshStandardMaterial({
    map: startTex,
    roughness: 0.58,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const startGeo = buildTrackRibbonGeometry(track, -halfW + 0.35, halfW - 0.35, 0.03, 6, (i) => i < 2);
  group.add(new THREE.Mesh(startGeo, startMat));
  disposables.push(startTex, startMat, startGeo);

  // 6. Signature Monaco Emerald-Teal Runoff Aprons
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x106b59,
    roughness: 0.76,
    metalness: 0.06,
  });
  const apronL = buildTrackRibbonGeometry(track, -halfW - apronW, -halfW, -0.015, 18);
  const apronR = buildTrackRibbonGeometry(track, halfW, halfW + apronW, -0.015, 18);
  const apronLMesh = new THREE.Mesh(apronL, apronMat);
  const apronRMesh = new THREE.Mesh(apronR, apronMat);
  apronLMesh.receiveShadow = true;
  apronRMesh.receiveShadow = true;
  group.add(apronLMesh, apronRMesh);
  disposables.push(apronMat, apronL, apronR);

  // 7. Raised Red & White Apex Kerbs (Nano Banana Weathered Concrete + Skid Marks!)
  const kerbTex = loadRepeatTexture('/textures/f1-kerb.jpg', 1, 1);
  const kerbMat = new THREE.MeshStandardMaterial({
    map: kerbTex,
    bumpMap: kerbTex,
    bumpScale: 0.055,
    roughness: 0.72,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const leftKerbGeo = buildTrackRibbonGeometry(
    track,
    -halfW - 1.15,
    -halfW + 0.25,
    0.045,
    4.6,
    (idx) => Math.abs(track.samples[idx].curvature) > 0.0018
  );
  const rightKerbGeo = buildTrackRibbonGeometry(
    track,
    halfW - 0.25,
    halfW + 1.15,
    0.045,
    4.6,
    (idx) => Math.abs(track.samples[idx].curvature) > 0.0018
  );
  group.add(new THREE.Mesh(leftKerbGeo, kerbMat), new THREE.Mesh(rightKerbGeo, kerbMat));
  disposables.push(kerbTex, kerbMat, leftKerbGeo, rightKerbGeo);

  // 8. Viaduct Deck, Monaco Armco Barriers (Nano Banana Galvanized Steel + Carbon Panel!), Stanchions & Streetlamps
  const deckGeoL = buildVerticalRibbonGeometry(track, -halfW - apronW - 0.2, -2.4, 0.05);
  const deckGeoR = buildVerticalRibbonGeometry(track, halfW + apronW + 0.2, -2.4, 0.05);
  const deckMat = new THREE.MeshStandardMaterial({
    color: 0xd0cbc2,
    map: viaductStoneTex,
    bumpMap: viaductStoneTex,
    bumpScale: 0.05,
    roughness: 0.84,
    side: THREE.DoubleSide,
  });
  group.add(new THREE.Mesh(deckGeoL, deckMat), new THREE.Mesh(deckGeoR, deckMat));
  disposables.push(deckMat, deckGeoL, deckGeoR);

  const barrierTex = loadRepeatTexture('/textures/f1-barrier.jpg', 1, 1);
  barrierTex.wrapT = THREE.ClampToEdgeWrapping;
  const barrierMat = new THREE.MeshStandardMaterial({
    map: barrierTex,
    bumpMap: barrierTex,
    bumpScale: 0.075,
    roughness: 0.44,
    metalness: 0.34,
    envMapIntensity: 0.65,
    side: THREE.DoubleSide,
  });
  const barrierL = buildVerticalRibbonGeometry(track, -halfW - apronW + 0.05, 0.0, 1.24, 9.5);
  const barrierR = buildVerticalRibbonGeometry(track, halfW + apronW - 0.05, 0.0, 1.24, 9.5);
  group.add(new THREE.Mesh(barrierL, barrierMat), new THREE.Mesh(barrierR, barrierMat));
  disposables.push(barrierTex, barrierMat, barrierL, barrierR);

  const postGeo = new THREE.BoxGeometry(0.14, 1.55, 0.14);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.65 });
  const lampGlowMat = new THREE.MeshBasicMaterial({ color: nightMode ? 0x38bdf8 : 0xfff0b3 });
  disposables.push(postGeo, postMat, lampGlowMat);

  const postStep = 6;
  const postCount = Math.ceil(track.samples.length / postStep) * 2;
  const postInst = new THREE.InstancedMesh(postGeo, postMat, postCount);
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (let i = 0; i < track.samples.length; i += postStep) {
    const sp = track.samples[i];
    const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
    for (const side of [-1, 1]) {
      const pos = sp.pos.clone().addScaledVector(sp.right, side * (halfW + apronW + 0.08)).addScaledVector(sp.up, 0.82);
      dummy.position.copy(pos);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      if (pIdx < postCount) postInst.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  postInst.instanceMatrix.needsUpdate = true;
  group.add(postInst);

  // Elegant coastal boulevard streetlamps
  const lampPoleGeo = new THREE.CylinderGeometry(0.07, 0.11, 9.2, 6);
  const lampArmGeo = new THREE.BoxGeometry(2.4, 0.09, 0.22);
  const lampStep = 26;
  const lampCount = Math.ceil(track.samples.length / lampStep);
  const poleInst = new THREE.InstancedMesh(lampPoleGeo, postMat, lampCount);
  const armInst = new THREE.InstancedMesh(lampArmGeo, lampGlowMat, lampCount);
  let lIdx = 0;
  for (let i = 0; i < track.samples.length && lIdx < lampCount; i += lampStep) {
    const sp = track.samples[i];
    const side = (i / lampStep) % 2 === 0 ? 1 : -1;
    const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
    const polePos = sp.pos.clone().addScaledVector(sp.right, side * (halfW + apronW + 0.55)).addScaledVector(sp.up, 4.6);
    dummy.position.copy(polePos);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(lIdx, dummy.matrix);

    const armPos = sp.pos.clone().addScaledVector(sp.right, side * (halfW + apronW - 0.6)).addScaledVector(sp.up, 9.15);
    dummy.position.copy(armPos);
    dummy.updateMatrix();
    armInst.setMatrixAt(lIdx, dummy.matrix);
    lIdx++;
  }
  poleInst.instanceMatrix.needsUpdate = true;
  armInst.instanceMatrix.needsUpdate = true;
  group.add(poleInst, armInst);
  disposables.push(lampPoleGeo, lampArmGeo);

  // 9. DENSE PHOTOREALISTIC 3-ARCHETYPE MONACO COASTAL METROPOLIS (World-Space UV Scaled!)
  const glassTex = loadRepeatTexture('/textures/facade-glass.jpg', 1, 1);
  const hotelTex = loadRepeatTexture('/textures/facade-hotel.jpg', 1, 1);
  const obsidianTex = loadRepeatTexture('/textures/facade-obsidian.jpg', 1, 1);

  const glassMat = new THREE.MeshPhysicalMaterial({
    map: glassTex,
    roughness: 0.2,
    metalness: 0.28,
    clearcoat: 0.65,
    clearcoatRoughness: 0.14,
    envMapIntensity: 0.72,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
  });
  const hotelMat = new THREE.MeshStandardMaterial({
    map: hotelTex,
    roughness: 0.7,
    metalness: 0.05,
    envMapIntensity: 0.45,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
  });
  const obsidianMat = new THREE.MeshPhysicalMaterial({
    map: obsidianTex,
    roughness: 0.16,
    metalness: 0.44,
    clearcoat: 0.78,
    clearcoatRoughness: 0.12,
    envMapIntensity: 0.85,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
  });

  const roofSlabMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x1e293b : 0xe4dccb,
    roughness: 0.68,
    metalness: 0.05,
  });
  const mechBoxMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x263445 : 0x9aa6b4,
    roughness: 0.56,
    metalness: 0.3,
  });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xe5281e });
  disposables.push(glassTex, hotelTex, obsidianTex, glassMat, hotelMat, obsidianMat, roofSlabMat, mechBoxMat, beaconMat);

  const batchGlass = new BuildingBatchBuilder();
  const batchHotel = new BuildingBatchBuilder();
  const batchObsidian = new BuildingBatchBuilder();

  const roofSlabs: Array<{ x: number; y: number; z: number; w: number; h: number; d: number; yaw: number }> = [];
  const mechPent: Array<{ x: number; y: number; z: number; w: number; h: number; d: number; yaw: number }> = [];
  const beacons: Array<{ x: number; y: number; z: number; h: number; w: number }> = [];

  const addArchitecturalTower = (
    archType: 0 | 1 | 2,
    x: number,
    baseY: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw: number,
    isPeak: boolean,
    level: number
  ) => {
    const batch = archType === 0 ? batchGlass : archType === 1 ? batchHotel : batchObsidian;
    const tileM = archType === 1 ? 21 : 23;

    if (h > 28) {
      const lowerH = h * 0.64;
      const upperH = h * 0.36;
      batch.addBox(x, baseY, z, w, lowerH, d, yaw, tileM);
      roofSlabs.push({ x, y: baseY + lowerH + 0.4, z, w: w * 1.07, h: 0.85, d: d * 1.07, yaw });

      const uw = w * 0.72;
      const ud = d * 0.72;
      batch.addBox(x, baseY + lowerH, z, uw, upperH, ud, yaw, tileM);
      roofSlabs.push({ x, y: baseY + h + 0.4, z, w: uw * 1.08, h: 0.85, d: ud * 1.08, yaw });

      mechPent.push({ x, y: baseY + h + 2.2, z, w: uw * 0.44, h: 3.0, d: ud * 0.44, yaw });

      if (isPeak || level >= 4) {
        beacons.push({ x, y: baseY + h + 3.7, z, h: isPeak ? 10 : 4.2, w: isPeak ? 0.55 : 0.35 });
      }
    } else {
      batch.addBox(x, baseY, z, w, h, d, yaw, tileM);
      roofSlabs.push({ x, y: baseY + h + 0.35, z, w: w * 1.06, h: 0.75, d: d * 1.06, yaw });
      if (h > 14) {
        mechPent.push({ x, y: baseY + h + 1.5, z, w: w * 0.36, h: 2.0, d: d * 0.36, yaw });
      }
    }
  };

  // 9A. Frontline Real GitHub Commit Towers directly beside the circuit!
  for (const tw of track.towers) {
    const sp =
      track.samples[
        Math.min(
          track.samples.length - 1,
          Math.floor(((tw.dayIndex + 0.5) / Math.max(1, track.profile.days.length)) * track.samples.length)
        )
      ];
    const w = tw.width * 1.35;
    const d = tw.depth * 1.28;
    const pos = sp.pos.clone().addScaledVector(sp.right, tw.side * (halfW + apronW + 6.4 + d * 0.5));
    const baseY = sp.pos.y - 3.6;

    let archType: 0 | 1 | 2 = 0;
    if (tw.level >= 4 || tw.isPeak) archType = tw.dayIndex % 3 === 0 ? 2 : 0;
    else if (tw.level === 3) archType = tw.dayIndex % 2 === 0 ? 0 : 2;
    else archType = tw.dayIndex % 3 === 0 ? 0 : 1;

    addArchitecturalTower(archType, pos.x, baseY, pos.z, w, tw.height * 1.12, d, tw.yaw, tw.isPeak, tw.level);
  }

  // Track clearance & dry-land check so background buildings never float in open bridge water
  const isClearOfTrack = (x: number, z: number, minClearance: number): boolean => {
    const minSq = minClearance * minClearance;
    for (let k = 0; k < track.samples.length; k += 4) {
      const p = track.samples[k].pos;
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < minSq) return false;
    }
    return true;
  };

  const isOnCoastalLand = (x: number, z: number): boolean => {
    let bestD2 = Infinity;
    let onBridge = false;
    for (let k = 0; k < track.samples.length; k += 4) {
      const spk = track.samples[k];
      const dx = spk.pos.x - x;
      const dz = spk.pos.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        onBridge = spk.isBridge;
      }
    }
    return !onBridge && bestD2 < 85 * 85;
  };

  // 9B. Dense Multi-Tiered Monte Carlo City Blocks (2nd & 3rd stepped skyline layers!)
  for (let i = 4; i < track.samples.length; i += 8) {
    const sp = track.samples[i];
    if (sp.isBridge) continue;
    const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
    for (const side of [-1, 1]) {
      // Mid-row coastal architecture
      const distMid = halfW + apronW + 25 + ((i * 11) % 14);
      const mx = sp.pos.x + sp.right.x * side * distMid;
      const mz = sp.pos.z + sp.right.z * side * distMid;
      if (isClearOfTrack(mx, mz, 22) && isOnCoastalLand(mx, mz)) {
        const bw = 16 + ((i * 13) % 12);
        const bd = 14 + ((i * 7) % 10);
        const bh = 22 + ((i * 23 + (side > 0 ? 15 : 5)) % 46);
        const archType = ((i + (side > 0 ? 1 : 0)) % 3) as 0 | 1 | 2;
        addArchitecturalTower(archType, mx, sp.pos.y - 3.8, mz, bw, bh, bd, yaw, false, 1);
      }

      // Tall hillside high-rise backdrop every 2nd step
      if (i % 16 === 4) {
        const distFar = halfW + apronW + 52 + ((i * 19) % 24);
        const fx = sp.pos.x + sp.right.x * side * distFar;
        const fz = sp.pos.z + sp.right.z * side * distFar;
        if (isClearOfTrack(fx, fz, 34) && isOnCoastalLand(fx, fz)) {
          const bw = 20 + ((i * 17) % 14);
          const bd = 18 + ((i * 11) % 12);
          const bh = 36 + ((i * 31 + (side > 0 ? 9 : 21)) % 56);
          const archType = ((i + (side > 0 ? 2 : 0)) % 3) as 0 | 1 | 2;
          addArchitecturalTower(archType, fx, sp.pos.y - 3.8, fz, bw, bh, bd, yaw, false, 2);
        }
      }
    }
  }

  const glassGeo = batchGlass.build();
  if (glassGeo) {
    const m = new THREE.Mesh(glassGeo, glassMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    disposables.push(glassGeo);
  }
  const hotelGeo = batchHotel.build();
  if (hotelGeo) {
    const m = new THREE.Mesh(hotelGeo, hotelMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    disposables.push(hotelGeo);
  }
  const obsidianGeo = batchObsidian.build();
  if (obsidianGeo) {
    const m = new THREE.Mesh(obsidianGeo, obsidianMat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    disposables.push(obsidianGeo);
  }

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  disposables.push(unitBox);

  if (roofSlabs.length > 0) {
    const slabInst = new THREE.InstancedMesh(unitBox, roofSlabMat, roofSlabs.length);
    roofSlabs.forEach((s, i) => {
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(s.w, s.h, s.d);
      dummy.updateMatrix();
      slabInst.setMatrixAt(i, dummy.matrix);
    });
    slabInst.instanceMatrix.needsUpdate = true;
    group.add(slabInst);
  }

  if (mechPent.length > 0) {
    const mechInst = new THREE.InstancedMesh(unitBox, mechBoxMat, mechPent.length);
    mechPent.forEach((s, i) => {
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(s.w, s.h, s.d);
      dummy.updateMatrix();
      mechInst.setMatrixAt(i, dummy.matrix);
    });
    mechInst.instanceMatrix.needsUpdate = true;
    group.add(mechInst);
  }

  if (beacons.length > 0) {
    const bcnInst = new THREE.InstancedMesh(unitBox, beaconMat, beacons.length);
    beacons.forEach((b, i) => {
      dummy.position.set(b.x, b.y + b.h * 0.5, b.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.w, b.h, b.w);
      dummy.updateMatrix();
      bcnInst.setMatrixAt(i, dummy.matrix);
    });
    bcnInst.instanceMatrix.needsUpdate = true;
    group.add(bcnInst);
  }

  // 10. Start/Finish Grandstands with Nano Banana Spectator Seating & Tensioned Canopies
  const grandstandTex = loadRepeatTexture('/textures/grandstand-crowd.jpg', 1, 1);
  grandstandTex.wrapT = THREE.ClampToEdgeWrapping;
  const standBaseMat = new THREE.MeshStandardMaterial({
    color: 0x222c3a,
    map: carbonWeaveTex,
    roughness: 0.68,
    metalness: 0.25,
  });
  const standCrowdMat = new THREE.MeshStandardMaterial({
    map: grandstandTex,
    roughness: 0.72,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.4, side: THREE.DoubleSide });
  disposables.push(grandstandTex, standBaseMat, standCrowdMat, canopyMat);
  for (const offsetIdx of [3, 10]) {
    const sp = track.samples[offsetIdx % track.samples.length];
    if (sp.isBridge) continue;
    const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
    for (const side of [-1, 1]) {
      const gx = sp.pos.x + sp.right.x * side * (halfW + apronW + 10.5);
      const gz = sp.pos.z + sp.right.z * side * (halfW + apronW + 10.5);
      const gs = new THREE.Group();
      gs.position.set(gx, sp.pos.y, gz);
      gs.rotation.y = yaw;

      // Solid structural grandstand plinth & back wall
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.2, 24), standBaseMat);
      plinth.position.set(side * 0.4, 1.1, 0);
      gs.add(plinth);
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 8.6, 24), standBaseMat);
      backWall.position.set(side * 3.8, 4.3, 0);
      gs.add(backWall);

      // Sloped stadium spectator deck facing the track with Nano Banana crowd texture!
      const crowdSlope = new THREE.Mesh(new THREE.PlaneGeometry(23.6, 8.8), standCrowdMat);
      crowdSlope.position.set(side * 0.35, 4.6, 0);
      crowdSlope.rotation.order = 'YXZ';
      crowdSlope.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      crowdSlope.rotation.x = -0.64;
      gs.add(crowdSlope);

      // Steel canopy pillars & tensioned white Riviera stadium roof
      for (const zCol of [-11.2, 0, 11.2]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.32, 9.2, 0.32), standBaseMat);
        col.position.set(side * 3.6, 4.6, zCol);
        gs.add(col);
      }
      const roof = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.28, 24.6), canopyMat);
      roof.position.set(side * 0.4, 9.1, 0);
      roof.rotation.z = side * -0.14;
      roof.castShadow = true;
      gs.add(roof);
      group.add(gs);
    }
  }

  // 11. Photorealistic Curved Mediterranean Palm Boulevard (Ringed Bark + Nano Banana RGBA Botanical Fronds!)
  const { trunkGeo, canopyGeo } = buildPalmTreeParts();
  const palmBarkTex = createPalmBarkTexture();
  const palmFrondTex = new THREE.TextureLoader().load('/textures/palm-frond.png');
  palmFrondTex.colorSpace = THREE.SRGBColorSpace;
  palmFrondTex.anisotropy = 8;
  const trunkMat = new THREE.MeshStandardMaterial({ map: palmBarkTex, bumpMap: palmBarkTex, bumpScale: 0.08, roughness: 0.92 });
  const palmCanopyMat = new THREE.MeshStandardMaterial({
    map: palmFrondTex,
    alphaTest: 0.28,
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  disposables.push(trunkGeo, canopyGeo, palmBarkTex, palmFrondTex, trunkMat, palmCanopyMat);

  const palmPositions: Array<{ pos: THREE.Vector3; yaw: number; scale: number }> = [];
  for (let i = 2; i < track.samples.length; i += 5) {
    const sp = track.samples[i];
    if (sp.isBridge) continue;
    const side = i % 10 === 2 ? -1 : 1;
    const p = sp.pos.clone().addScaledVector(sp.right, side * (halfW + apronW + 3.2)).addScaledVector(sp.up, -0.2);
    palmPositions.push({ pos: p, yaw: i * 1.37, scale: 0.9 + ((i * 7) % 5) * 0.12 });
  }
  if (palmPositions.length > 0) {
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, palmPositions.length);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, palmCanopyMat, palmPositions.length);
    trunkInst.castShadow = true;
    canopyInst.castShadow = true;
    palmPositions.forEach((pt, idx) => {
      dummy.position.copy(pt.pos);
      dummy.rotation.set(0.06, pt.yaw, 0.04);
      dummy.scale.setScalar(pt.scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(idx, dummy.matrix);
      canopyInst.setMatrixAt(idx, dummy.matrix);
    });
    trunkInst.instanceMatrix.needsUpdate = true;
    canopyInst.instanceMatrix.needsUpdate = true;
    group.add(trunkInst, canopyInst);
  }

  // 12. Sleek Architectural Cable-Stayed Suspension Bridges (Nano Banana Architectural Concrete Pylons!)
  const pylonTex = loadRepeatTexture('/textures/quay-stone.jpg', 1, 5);
  const pylonMat = new THREE.MeshStandardMaterial({
    color: 0xe2e4e8,
    map: pylonTex,
    bumpMap: pylonTex,
    bumpScale: 0.04,
    roughness: 0.62,
    metalness: 0.08,
  });
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.28,
    metalness: 0.84,
    emissive: new THREE.Color(0x38bdf8),
    emissiveIntensity: nightMode ? 0.75 : 0.0,
  });
  disposables.push(pylonTex, pylonMat, cableMat);

  const pylonGeo = new THREE.BoxGeometry(1.75, 1, 2.2);
  const beamGeo = new THREE.BoxGeometry(1, 1.5, 1.5);
  const cableGeo = new THREE.CylinderGeometry(0.052, 0.052, 1, 6);
  disposables.push(pylonGeo, beamGeo, cableGeo);

  for (const br of track.bridges) {
    const spanSamples = br.endSample - br.startSample;
    const pylonFracs = br.lengthM > 190 ? [0.28, 0.72] : [0.5];
    const towerH = Math.min(72, 38 + br.daysOff * 1.0);

    for (const frac of pylonFracs) {
      const pIdxSample = Math.min(track.samples.length - 1, Math.floor(br.startSample + spanSamples * frac));
      const sp = track.samples[pIdxSample];
      const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
      // Anchor pylons & cables comfortably outside the barrier so cables NEVER cross the chase camera!
      const pylonOffset = halfW + apronW + 2.35;

      const leftBase = sp.pos.clone().addScaledVector(sp.right, -pylonOffset);
      const rightBase = sp.pos.clone().addScaledVector(sp.right, pylonOffset);

      for (const base of [leftBase, rightBase]) {
        const colH = towerH + base.y + 6;
        const col = new THREE.Mesh(pylonGeo, pylonMat);
        col.scale.set(1, colH, 1);
        col.position.set(base.x, colH * 0.5 - 6, base.z);
        col.rotation.y = yaw;
        col.castShadow = true;
        group.add(col);
      }

      for (const beamFrac of [0.58, 0.9]) {
        const beam = new THREE.Mesh(beamGeo, pylonMat);
        beam.scale.set(pylonOffset * 2 + 1.0, 1, 1);
        beam.position.set(sp.pos.x, sp.pos.y + towerH * beamFrac, sp.pos.z);
        beam.rotation.y = yaw;
        group.add(beam);
      }

      const leftTop = new THREE.Vector3(leftBase.x, leftBase.y + towerH - 2.8, leftBase.z);
      const rightTop = new THREE.Vector3(rightBase.x, rightBase.y + towerH - 2.8, rightBase.z);
      const anchorStep = Math.max(3, Math.floor(spanSamples / 14));
      for (let k = br.startSample + 2; k < br.endSample - 2; k += anchorStep) {
        if (Math.abs(k - pIdxSample) < 2) continue;
        const asp = track.samples[k];
        for (const side of [-1, 1]) {
          const topPt = side === -1 ? leftTop : rightTop;
          const deckPt = asp.pos
            .clone()
            .addScaledVector(asp.right, side * (halfW + apronW + 2.0))
            .addScaledVector(asp.up, 0.35);
          const dir = new THREE.Vector3().subVectors(deckPt, topPt);
          const len = dir.length();
          if (len > 140) continue;
          const mid = new THREE.Vector3().addVectors(topPt, deckPt).multiplyScalar(0.5);
          const cable = new THREE.Mesh(cableGeo, cableMat);
          cable.scale.set(1, len, 1);
          cable.position.copy(mid);
          cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
          group.add(cable);
        }
      }
    }
  }

  // 13. Luxury Monaco Superyachts & Racing Sailboats Anchored in the Sapphire Bay (Nano Banana Burmese Teak!)
  const boatAnchors: Array<{ group: THREE.Group; baseY: number; phase: number }> = [];
  const yachtTeakTex = loadRepeatTexture('/textures/yacht-teak.jpg', 2, 3);
  const hullMat = new THREE.MeshPhysicalMaterial({
    color: 0xf8fafc,
    roughness: 0.18,
    metalness: 0.08,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
  });
  const yachtGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1220, roughness: 0.08, metalness: 0.9, clearcoat: 1.0 });
  const teakMat = new THREE.MeshStandardMaterial({
    map: yachtTeakTex,
    bumpMap: yachtTeakTex,
    bumpScale: 0.025,
    roughness: 0.64,
    metalness: 0.04,
  });
  const sailWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55, side: THREE.DoubleSide });
  const sailRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.55, side: THREE.DoubleSide });
  const hullGeo = new THREE.ConeGeometry(1.8, 7.5, 6);
  hullGeo.rotateX(Math.PI / 2);
  hullGeo.scale(1, 0.42, 1);
  const sailGeo = new THREE.ConeGeometry(2.6, 10.5, 3);
  sailGeo.scale(0.18, 1, 1);
  disposables.push(yachtTeakTex, hullMat, yachtGlassMat, teakMat, sailWhiteMat, sailRedMat, hullGeo, sailGeo);

  for (let b = 0; b < 32; b++) {
    const angle = (b / 32) * Math.PI * 2 + 0.14;
    const dist = track.bounds.radius * (0.36 + (b % 5) * 0.22);
    const bx = track.bounds.center.x + Math.cos(angle) * dist;
    const bz = track.bounds.center.z + Math.sin(angle) * dist;
    if (!isClearOfTrack(bx, bz, 38)) continue;

    let vessel: THREE.Group;
    if (b % 2 === 0) {
      vessel = buildSuperYacht(hullMat, yachtGlassMat, teakMat);
      vessel.scale.setScalar(0.95 + (b % 2) * 0.3);
    } else {
      vessel = new THREE.Group();
      const hull = new THREE.Mesh(hullGeo, hullMat);
      hull.position.y = 0.5;
      const sail = new THREE.Mesh(sailGeo, b % 4 === 1 ? sailRedMat : sailWhiteMat);
      sail.position.set(0, 5.8, -0.3);
      vessel.add(hull, sail);
      vessel.scale.setScalar(1.0 + (b % 3) * 0.22);
    }
    vessel.position.set(bx, 0.08, bz);
    vessel.rotation.y = angle + Math.PI * 0.42;
    group.add(vessel);
    boatAnchors.push({ group: vessel, baseY: 0.08, phase: b * 0.8 });
  }

  // 14. Sleek Elevated Dark-Carbon FIA Gantries + Physical 5-Pod F1 Start Lights (Nano Banana Carbon!)
  const gantrySteelMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4b2,
    map: carbonWeaveTex,
    bumpMap: carbonWeaveTex,
    bumpScale: 0.03,
    roughness: 0.36,
    metalness: 0.52,
  });
  const gantryPillarGeo = new THREE.BoxGeometry(0.55, 12.6, 0.55);
  const gantrySignGeo = new THREE.BoxGeometry(track.roadWidth + apronW * 2 + 1.0, 1.85, 0.36);
  disposables.push(gantrySteelMat, gantryPillarGeo, gantrySignGeo);

  const startLightMats: THREE.MeshBasicMaterial[] = [];
  for (let l = 0; l < 5; l++) {
    const m = new THREE.MeshBasicMaterial({ color: 0x1e293b });
    startLightMats.push(m);
    disposables.push(m);
  }

  for (const g of track.gantries) {
    const sp = track.samples[g.sampleIndex % track.samples.length];
    const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
    const gantryGroup = new THREE.Group();
    gantryGroup.position.copy(sp.pos);
    gantryGroup.rotation.y = yaw;

    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(gantryPillarGeo, gantrySteelMat);
      leg.position.set(side * (halfW + apronW + 0.6), 6.3, 0);
      leg.castShadow = true;
      gantryGroup.add(leg);
    }

    const signTex = createGantrySignTexture(g.title, g.subtitle, g.kind);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });
    const signMesh = new THREE.Mesh(gantrySignGeo, [
      gantrySteelMat,
      gantrySteelMat,
      gantrySteelMat,
      gantrySteelMat,
      signMat,
      signMat,
    ]);
    signMesh.position.set(0, 11.4, 0);
    gantryGroup.add(signMesh);

    if (g.kind === 'start') {
      const podGeo = new THREE.BoxGeometry(0.68, 0.94, 0.44);
      const bulbGeo = new THREE.SphereGeometry(0.22, 12, 12);
      disposables.push(podGeo, bulbGeo);
      for (let l = 0; l < 5; l++) {
        const lx = (l - 2) * 1.4;
        const pod = new THREE.Mesh(podGeo, gantrySteelMat);
        pod.position.set(lx, 9.4, 0.14);
        gantryGroup.add(pod);

        const bulb = new THREE.Mesh(bulbGeo, startLightMats[l]);
        bulb.position.set(lx, 9.4, -0.12);
        gantryGroup.add(bulb);
      }
    }

    group.add(gantryGroup);
    disposables.push(signTex, signMat);
  }

  // 15. Corner Chevron Boards
  const chevronTex = createChevronTexture();
  const chevronMat = new THREE.MeshBasicMaterial({ map: chevronTex, side: THREE.DoubleSide });
  const chevronGeo = new THREE.PlaneGeometry(4.4, 2.0);
  disposables.push(chevronTex, chevronMat, chevronGeo);

  for (const turn of track.turns) {
    if (turn.severity < 2) continue;
    const apexIdx = Math.floor((turn.s / track.totalLength) * track.samples.length) % track.samples.length;
    const outsideSide = turn.direction === 'right' ? -1 : 1;
    for (const offset of [-5, 0, 5]) {
      const idx = (apexIdx + offset + track.samples.length) % track.samples.length;
      const sp = track.samples[idx];
      const board = new THREE.Mesh(chevronGeo, chevronMat);
      const pos = sp.pos
        .clone()
        .addScaledVector(sp.right, outsideSide * (halfW + apronW + 1.8))
        .addScaledVector(sp.up, 2.25);
      board.position.copy(pos);
      board.lookAt(pos.clone().addScaledVector(sp.tangent, -12));
      group.add(board);
    }
  }

  const applyNightMode = (night: boolean) => {
    const nVal = night ? 1 : 0;
    sky.uniforms.uNight.value = nVal;
    ocean.uniforms.uNight.value = nVal;

    glassMat.emissive.setHex(night ? 0x1e4a44 : 0x000000);
    glassMat.emissiveIntensity = night ? 0.55 : 0.0;

    hotelMat.emissive.setHex(night ? 0x3b2d1b : 0x000000);
    hotelMat.emissiveIntensity = night ? 0.35 : 0.0;

    obsidianMat.emissive.setHex(night ? 0x263850 : 0x000000);
    obsidianMat.emissiveIntensity = night ? 0.62 : 0.0;

    roofSlabMat.color.setHex(night ? 0x1e293b : 0xe4dccb);
    landMat.color.setHex(night ? 0x1b2e2c : 0xbec9bc);
    promenadeMat.color.setHex(night ? 0x263445 : 0xd6cfc2);
    cableMat.emissiveIntensity = night ? 0.78 : 0.0;
    lampGlowMat.color.setHex(night ? 0x38bdf8 : 0xfff0b3);

    mountainMats[0].color.setHex(night ? 0x1a2c3e : 0xcbd5ce);
    mountainMats[1].color.setHex(night ? 0x122030 : 0xa5bac2);
  };

  const setStartLights = (step: number) => {
    for (let i = 0; i < 5; i++) {
      if (step === 3) startLightMats[i].color.setHex(i < 2 ? 0xff1e1e : 0x1e293b);
      else if (step === 2) startLightMats[i].color.setHex(i < 4 ? 0xff1e1e : 0x1e293b);
      else if (step === 1) startLightMats[i].color.setHex(0xff1e1e);
      else if (step === 0) startLightMats[i].color.setHex(0x22c55e);
      else startLightMats[i].color.setHex(0x1e293b);
    }
  };

  applyNightMode(nightMode);

  const updateAnimation = (timeSec: number, carPos: THREE.Vector3) => {
    sky.uniforms.uTime.value = timeSec;
    ocean.uniforms.uTime.value = timeSec;
    sky.mesh.position.set(carPos.x, 0, carPos.z);

    for (const b of boatAnchors) {
      b.group.position.y = b.baseY + Math.sin(timeSec * 1.25 + b.phase) * 0.16;
      b.group.rotation.z = Math.sin(timeSec * 0.95 + b.phase) * 0.028;
    }
  };

  return {
    group,
    heroSampleIndex,
    skyUniforms: sky.uniforms,
    waterUniforms: ocean.uniforms,
    startLightMats,
    updateAnimation,
    applyNightMode,
    setStartLights,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
