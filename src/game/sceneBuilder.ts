import * as THREE from 'three';
import { TrackData } from '../types';

export interface BuiltCircuitWorld {
  group: THREE.Group;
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
  towerGlassMat: THREE.MeshPhysicalMaterial;
  towerSlabMat: THREE.MeshStandardMaterial;
  cableMat: THREE.MeshStandardMaterial;
  beaconMat: THREE.MeshBasicMaterial;
  lampGlowMat: THREE.MeshBasicMaterial;
  mountainMats: THREE.MeshBasicMaterial[];
  updateAnimation: (timeSec: number, carPos: THREE.Vector3) => void;
  applyNightMode: (night: boolean) => void;
  dispose: () => void;
}

function createSkyDome(sunDir: THREE.Vector3) {
  const uniforms = {
    uNight: { value: 0 },
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
  };

  const geo = new THREE.SphereGeometry(2800, 40, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.04;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);

        // Day Mediterranean coastal sky (deep coastal azure -> sunlit aqua -> warm golden horizon)
        vec3 dayZenith = vec3(0.16, 0.40, 0.62);
        vec3 dayMid = vec3(0.49, 0.72, 0.84);
        vec3 dayHorizon = vec3(0.95, 0.91, 0.79);
        vec3 daySky = mix(dayHorizon, dayMid, smoothstep(0.0, 0.24, elev));
        daySky = mix(daySky, dayZenith, smoothstep(0.22, 0.85, elev));

        // Night coastal cyberpunk sky
        vec3 nightZenith = vec3(0.025, 0.045, 0.10);
        vec3 nightMid = vec3(0.055, 0.095, 0.18);
        vec3 nightHorizon = vec3(0.09, 0.16, 0.26);
        vec3 nightSky = mix(nightHorizon, nightMid, smoothstep(0.0, 0.25, elev));
        nightSky = mix(nightSky, nightZenith, smoothstep(0.22, 0.85, elev));

        vec3 sky = mix(daySky, nightSky, uNight);

        // Sun & warm coastal Mie glow
        float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
        vec3 sunGlow = vec3(1.0, 0.93, 0.76) * (pow(sunDot, 12.0) * 0.42 + pow(sunDot, 160.0) * 0.95);
        vec3 moonGlow = vec3(0.45, 0.68, 0.95) * (pow(sunDot, 22.0) * 0.25 + pow(sunDot, 260.0) * 0.7);
        sky += mix(sunGlow, moonGlow, uNight);

        // Drifting Mediterranean cirrocumulus cloud layer
        if (dir.y > 0.03) {
          vec2 cloudUv = dir.xz / (dir.y + 0.14) * 1.45 + vec2(uTime * 0.008, uTime * 0.003);
          float c1 = fbm(cloudUv * 1.8);
          float c2 = fbm(cloudUv * 3.7 - vec2(uTime * 0.004, 0.0));
          float clouds = smoothstep(0.47, 0.78, c1 * 0.7 + c2 * 0.35);
          clouds *= smoothstep(0.03, 0.18, dir.y) * smoothstep(0.95, 0.4, dir.y);

          vec3 dayCloudCol = mix(vec3(0.86, 0.90, 0.92), vec3(1.0, 0.97, 0.90), pow(sunDot, 2.0));
          vec3 nightCloudCol = vec3(0.11, 0.16, 0.26);
          sky = mix(sky, mix(dayCloudCol, nightCloudCol, uNight), clouds * 0.72);
        }

        // Crisp starfield at night
        if (uNight > 0.05 && dir.y > 0.12) {
          vec2 starGrid = floor(dir.xz / (dir.y + 0.2) * 190.0);
          float s = hash(starGrid);
          if (s > 0.9965) {
            float twinkle = 0.65 + 0.35 * sin(uTime * 2.5 + s * 100.0);
            sky += vec3(0.85, 0.92, 1.0) * uNight * twinkle * smoothstep(0.12, 0.35, dir.y);
          }
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, uniforms, geo, mat };
}

function createOceanMesh(center: THREE.Vector3, radius: number, sunDir: THREE.Vector3) {
  const uniforms = {
    uNight: { value: 0 },
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
  };

  const geo = new THREE.PlaneGeometry(radius * 9, radius * 9, 1, 1);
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
        w += sin(p.x * 0.095 + t * 1.1 + cos(p.y * 0.06)) * 0.45;
        w += sin(p.y * 0.13 - t * 0.85 + p.x * 0.05) * 0.32;
        w += sin((p.x - p.y) * 0.21 + t * 1.55) * 0.18;
        w += cos((p.x + p.y * 1.4) * 0.34 - t * 1.9) * 0.09;
        return w;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float eps = 0.45;
        float hC = waveHeight(p, uTime);
        float hX = waveHeight(p + vec2(eps, 0.0), uTime);
        float hZ = waveHeight(p + vec2(0.0, eps), uTime);
        vec3 N = normalize(vec3(hC - hX, 1.35, hC - hZ));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);

        // Mediterranean turquoise / coastal teal ocean palette
        vec3 deepDay = vec3(0.06, 0.34, 0.39);
        vec3 shallowDay = vec3(0.14, 0.53, 0.54);
        vec3 skyRefDay = vec3(0.76, 0.85, 0.84);

        vec3 deepNight = vec3(0.02, 0.06, 0.11);
        vec3 shallowNight = vec3(0.04, 0.14, 0.20);
        vec3 skyRefNight = vec3(0.08, 0.18, 0.28);

        vec3 baseCol = mix(
          mix(deepDay, shallowDay, clamp(hC * 0.45 + 0.5, 0.0, 1.0)),
          mix(deepNight, shallowNight, clamp(hC * 0.45 + 0.5, 0.0, 1.0)),
          uNight
        );

        vec3 col = mix(baseCol, mix(skyRefDay, skyRefNight, uNight), clamp(fresnel * 0.78 + 0.1, 0.0, 0.88));

        // Sparkling sun specular shimmer on waves
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 110.0) * 1.4 + pow(max(dot(N, H), 0.0), 22.0) * 0.24;
        vec3 specCol = mix(vec3(1.0, 0.96, 0.84), vec3(0.35, 0.78, 0.95), uNight);
        col += specCol * spec;

        // Atmospheric distance fog blending smoothly into horizon
        float dist = length(cameraPosition - vWorldPos);
        float fogAmt = 1.0 - exp(-pow(dist * mix(0.00055, 0.00072, uNight), 1.65));
        vec3 horizonCol = mix(vec3(0.84, 0.88, 0.83), vec3(0.07, 0.12, 0.20), uNight);
        col = mix(col, horizonCol, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(center.x, 0, center.z);
  return { mesh, uniforms, geo, mat };
}

function createAsphaltTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 1024;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Rich weathered racing tarmac
  ctx.fillStyle = '#2d3136';
  ctx.fillRect(0, 0, w, h);

  // Soft subtle asphalt rolling variation
  for (let x = 0; x < w; x += 14) {
    const alpha = 0.006 + Math.random() * 0.01;
    ctx.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha * 1.4})`;
    ctx.fillRect(x, 0, 12, h);
  }

  // Fine organic mineral tarmac grain
  for (let i = 0; i < 42000; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.036)' : 'rgba(8,10,14,0.058)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Twin darker rubberized racing-line grooves
  const gradL = ctx.createLinearGradient(w * 0.18, 0, w * 0.42, 0);
  gradL.addColorStop(0, 'rgba(12,14,18,0)');
  gradL.addColorStop(0.5, 'rgba(12,14,18,0.34)');
  gradL.addColorStop(1, 'rgba(12,14,18,0)');
  ctx.fillStyle = gradL;
  ctx.fillRect(w * 0.18, 0, w * 0.24, h);

  const gradR = ctx.createLinearGradient(w * 0.58, 0, w * 0.82, 0);
  gradR.addColorStop(0, 'rgba(12,14,18,0)');
  gradR.addColorStop(0.5, 'rgba(12,14,18,0.34)');
  gradR.addColorStop(1, 'rgba(12,14,18,0)');
  ctx.fillStyle = gradR;
  ctx.fillRect(w * 0.58, 0, w * 0.24, h);

  // Crisp bright white painted circuit boundary lines
  ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
  ctx.fillRect(18, 0, 14, h);
  ctx.fillRect(w - 32, 0, 14, h);

  // Subtle dashed center guidance line
  ctx.fillStyle = 'rgba(241, 245, 249, 0.32)';
  for (let y = 32; y < h; y += 256) {
    ctx.fillRect(w * 0.5 - 5, y, 10, 118);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createKerbTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, 0, 64, 128);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 128, 64, 128);
  // Subtle rumble bevel shading
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  ctx.fillRect(0, 0, 8, 256);
  ctx.fillRect(56, 0, 8, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createBarrierTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  // Monaco style alternating slate-teal & crisp white crash barrier blocks
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#1e3a3a';
  ctx.fillRect(256, 0, 256, 128);
  // Dark concrete base & upper metallic rail trim
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 512, 20);
  ctx.fillStyle = '#334155';
  ctx.fillRect(0, 106, 512, 22);
  // Subtle panel seam
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(254, 0, 4, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createEmeraldGlassTowerTexture(night: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Rich coastal Monaco emerald-tinted reflective curtain wall
  const baseGrad = ctx.createLinearGradient(0, 0, 0, 512);
  if (night) {
    baseGrad.addColorStop(0, '#092425');
    baseGrad.addColorStop(1, '#0c1926');
  } else {
    baseGrad.addColorStop(0, '#1c6359');
    baseGrad.addColorStop(0.5, '#2b7d70');
    baseGrad.addColorStop(1, '#164d47');
  }
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Horizontal cream concrete slab balconies every floor
  const floors = 8;
  const fh = 512 / floors;
  for (let f = 0; f < floors; f++) {
    const y = f * fh;
    // Window panes with varied sky reflection & lit office warmth
    for (let col = 0; col < 8; col++) {
      const x = col * 64;
      const seed = (f * 13 + col * 29) % 11;
      if (night) {
        ctx.fillStyle =
          seed < 4
            ? 'rgba(250, 232, 180, 0.72)'
            : seed < 6
              ? 'rgba(56, 189, 248, 0.34)'
              : 'rgba(10, 22, 34, 0.65)';
      } else {
        ctx.fillStyle =
          seed < 3
            ? 'rgba(190, 235, 220, 0.34)'
            : seed < 6
              ? 'rgba(12, 48, 45, 0.32)'
              : 'rgba(110, 188, 172, 0.24)';
      }
      ctx.fillRect(x + 4, y + 14, 56, fh - 18);

      // Subtle diagonal glass highlight reflection
      if (!night) {
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(x + 8, y + 16, 18, fh - 22);
      }
    }

    // Warm cream concrete balcony slab band (iconic Monaco terraced tower look!)
    ctx.fillStyle = night ? '#273545' : '#e6e2d5';
    ctx.fillRect(0, y, 512, 12);
    ctx.fillStyle = night ? '#121b26' : 'rgba(15, 38, 36, 0.32)';
    ctx.fillRect(0, y + 12, 512, 3);
  }

  // Crisp aluminum vertical mullions
  ctx.fillStyle = night ? 'rgba(148, 163, 184, 0.22)' : 'rgba(241, 245, 242, 0.55)';
  for (let col = 0; col < 8; col++) {
    ctx.fillRect(col * 64, 0, 3, 512);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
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
      ctx.fillStyle = (r + col) % 2 === 0 ? '#f8fafc' : '#181c22';
      ctx.fillRect(col * cw, r * ch, cw, ch);
    }
  }
  ctx.fillStyle = '#ea3829';
  ctx.fillRect(0, 0, 512, 10);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGantrySignTexture(
  title: string,
  subtitle: string,
  kind: 'start' | 'month' | 'bridge' | 'peak'
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 224;
  const ctx = c.getContext('2d')!;

  if (kind === 'bridge' || kind === 'peak') {
    // Iconic git.gp electric lime-green overhead highway sign!
    ctx.fillStyle = '#c4ea46';
    ctx.fillRect(0, 0, 1024, 224);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, 1004, 204);

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 66px "Barlow Condensed", "Impact", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 512, 86);

    ctx.fillStyle = '#1e293b';
    ctx.font = '700 34px "IBM Plex Mono", monospace';
    ctx.fillText(subtitle, 512, 158);
  } else {
    // High-contrast F1 charcoal highway gantry with crimson / lime tag
    ctx.fillStyle = '#11161e';
    ctx.fillRect(0, 0, 1024, 224);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, 1008, 208);

    ctx.fillStyle = kind === 'start' ? '#ea3829' : '#c4ea46';
    ctx.fillRect(8, 8, 24, 208);
    ctx.fillRect(992, 8, 24, 208);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 66px "Barlow Condensed", "Impact", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 512, 88);

    ctx.fillStyle = kind === 'start' ? '#fca5a5' : '#bef264';
    ctx.font = '600 32px "IBM Plex Mono", monospace';
    ctx.fillText(subtitle, 512, 156);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createChevronTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#facc15';
  for (let i = 0; i < 3; i++) {
    const ox = 24 + i * 76;
    ctx.beginPath();
    ctx.moveTo(ox, 16);
    ctx.lineTo(ox + 36, 16);
    ctx.lineTo(ox + 68, 64);
    ctx.lineTo(ox + 36, 112);
    ctx.lineTo(ox, 112);
    ctx.lineTo(ox + 32, 64);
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

    const pL = sp.pos
      .clone()
      .addScaledVector(sp.right, innerOffset)
      .addScaledVector(sp.up, yOffset);
    const pR = sp.pos
      .clone()
      .addScaledVector(sp.right, outerOffset)
      .addScaledVector(sp.up, yOffset);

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

    const pB = sp.pos
      .clone()
      .addScaledVector(sp.right, lateralOffset)
      .addScaledVector(sp.up, yBottom);
    const pT = sp.pos
      .clone()
      .addScaledVector(sp.right, lateralOffset)
      .addScaledVector(sp.up, yTop);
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
 * Creates distant misty coastal Mediterranean mountain silhouette rings around the bay.
 */
function buildMountainRing(
  center: THREE.Vector3,
  ringRadius: number,
  maxPeakH: number,
  colorHex: number,
  opacity: number,
  seedOffset: number
): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.MeshBasicMaterial } {
  const segs = 128;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    const x = center.x + Math.cos(theta) * ringRadius;
    const z = center.z + Math.sin(theta) * ringRadius;

    // Sculpted layered mountain peaks
    const ridge =
      Math.max(0, Math.sin(theta * 5 + seedOffset)) * 0.45 +
      Math.max(0, Math.cos(theta * 9 + seedOffset * 1.7)) * 0.35 +
      Math.max(0, Math.sin(theta * 17 - seedOffset * 0.8)) * 0.22;
    const yTop = 18 + ridge * maxPeakH;

    positions.push(x, -10, z, x, yTop, z);
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);

  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    fog: false,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  return { mesh, geo, mat };
}

/**
 * Builds a single crisp 3D coastal palm tree geometry (merged trunk + arched fronds) via instancing groups.
 */
function buildPalmTreeParts() {
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 8.6, 7);
  trunkGeo.translate(0, 4.3, 0);

  // Build 7 radiating drooping palm fronds merged into one clean canopy BufferGeometry
  const frondGeos: THREE.BufferGeometry[] = [];
  for (let f = 0; f < 7; f++) {
    const angle = (f / 7) * Math.PI * 2;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.quadraticCurveTo(1.6, 0.65, 3.6, 0.12);
    shape.quadraticCurveTo(1.8, -0.55, 0, 0);
    const fg = new THREE.ShapeGeometry(shape, 5);
    // Arch the frond gracefully downward along +X
    const pos = fg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const droop = Math.sin((px / 3.6) * Math.PI) * 0.9 - (px / 3.6) * (px / 3.6) * 1.45;
      pos.setXYZ(i, px, droop + 8.5, py);
    }
    fg.rotateY(angle);
    fg.computeVertexNormals();
    frondGeos.push(fg);
  }

  // Merge frond geometries manually cleanly
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of frondGeos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : 0;
  }
  const mergedPos = new Float32Array(totalVerts * 3);
  const mergedNorm = new Float32Array(totalVerts * 3);
  const mergedIdx = new Uint32Array(totalIdx);
  let vOff = 0;
  let iOff = 0;
  for (const g of frondGeos) {
    const p = g.attributes.position.array as Float32Array;
    const n = g.attributes.normal.array as Float32Array;
    mergedPos.set(p, vOff * 3);
    mergedNorm.set(n, vOff * 3);
    if (g.index) {
      const idxArr = g.index.array;
      for (let k = 0; k < idxArr.length; k++) {
        mergedIdx[iOff + k] = idxArr[k] + vOff;
      }
      iOff += idxArr.length;
    }
    vOff += g.attributes.position.count;
    g.dispose();
  }

  const canopyGeo = new THREE.BufferGeometry();
  canopyGeo.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  canopyGeo.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
  canopyGeo.setIndex(new THREE.BufferAttribute(mergedIdx, 1));

  return { trunkGeo, canopyGeo };
}

export function buildCircuitWorld(track: TrackData, nightMode: boolean): BuiltCircuitWorld {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const sunDir = new THREE.Vector3(0.62, 0.34, 0.7).normalize();

  const halfW = track.roadWidth * 0.5;
  const apronW = 2.6; // Iconic Monaco emerald-teal runoff apron width!

  // 1. Procedural GLSL Sky Dome (follows car so horizon never clips)
  const sky = createSkyDome(sunDir);
  group.add(sky.mesh);
  disposables.push(sky.geo, sky.mat);

  // 2. Animated Turquoise Coastal Ocean Plane
  const ocean = createOceanMesh(track.bounds.center, track.bounds.radius, sunDir);
  group.add(ocean.mesh);
  disposables.push(ocean.geo, ocean.mat);

  // 3. Distant Misty Coastal Mountain Silhouettes (2 atmospheric depth layers)
  const mtnNear = buildMountainRing(
    track.bounds.center,
    Math.max(1550, track.bounds.radius * 2.45),
    240,
    0x9eb8a8,
    0.58,
    1.1
  );
  const mtnFar = buildMountainRing(
    track.bounds.center,
    Math.max(2050, track.bounds.radius * 3.15),
    360,
    0xb7cabd,
    0.42,
    3.7
  );
  group.add(mtnFar.mesh, mtnNear.mesh);
  disposables.push(mtnNear.geo, mtnNear.mat, mtnFar.geo, mtnFar.mat);
  const mountainMats = [mtnNear.mat, mtnFar.mat];

  // 4. Sculpted Coastal Promenade Land Pads beneath non-bridge zones
  const landMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x162226 : 0xcbd5c8,
    roughness: 0.9,
    metalness: 0.04,
  });
  const seawallMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x1e293b : 0xd6d3c9,
    roughness: 0.85,
  });
  disposables.push(landMat, seawallMat);

  const islandGeo = new THREE.CylinderGeometry(48, 58, 5.2, 12);
  const islandList: Array<{ x: number; y: number; z: number; sx: number; sz: number }> = [];
  for (let i = 0; i < track.samples.length; i += 22) {
    const sp = track.samples[i];
    if (sp.isBridge) continue;
    const prevSp = track.samples[(i - 14 + track.samples.length) % track.samples.length];
    const nextSp = track.samples[(i + 14) % track.samples.length];
    if (prevSp.isBridge || nextSp.isBridge) continue;
    islandList.push({
      x: sp.pos.x,
      y: Math.min(sp.pos.y - 2.9, 2.5),
      z: sp.pos.z,
      sx: 1.05 + (i % 3) * 0.16,
      sz: 1.05 + ((i + 1) % 3) * 0.16,
    });
  }
  if (islandList.length > 0) {
    const islandInst = new THREE.InstancedMesh(islandGeo, landMat, islandList.length);
    islandInst.receiveShadow = true;
    const dObj = new THREE.Object3D();
    islandList.forEach((p, idx) => {
      dObj.position.set(p.x, p.y, p.z);
      dObj.scale.set(p.sx, 1, p.sz);
      dObj.rotation.set(0, idx * 0.55, 0);
      dObj.updateMatrix();
      islandInst.setMatrixAt(idx, dObj.matrix);
    });
    islandInst.instanceMatrix.needsUpdate = true;
    group.add(islandInst);
    disposables.push(islandGeo);
  }

  // 5. High-Detail Racing Asphalt Surface
  const asphaltTex = createAsphaltTexture();
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughness: 0.78,
    metalness: 0.08,
  });
  const roadGeo = buildTrackRibbonGeometry(track, -halfW, halfW, 0, 22);
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);
  disposables.push(asphaltTex, roadMat, roadGeo);

  // Start / Finish Checkered Strip
  const startTex = createStartFinishTexture();
  const startMat = new THREE.MeshStandardMaterial({
    map: startTex,
    roughness: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const startGeo = buildTrackRibbonGeometry(track, -halfW + 0.35, halfW - 0.35, 0.03, 6, (i) => i < 2);
  group.add(new THREE.Mesh(startGeo, startMat));
  disposables.push(startTex, startMat, startGeo);

  // 6. Signature Monaco Emerald-Teal Runoff Aprons on Both Sides!
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x137a65,
    roughness: 0.74,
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

  // 7. Raised Red & White Racing Apex Kerbs
  const kerbTex = createKerbTexture();
  const kerbMat = new THREE.MeshStandardMaterial({
    map: kerbTex,
    roughness: 0.65,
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

  // 8. Concrete Viaduct Deck Sides & Monaco Crash Barriers + Steel Stanchions + Yellow Bollards
  const deckGeoL = buildVerticalRibbonGeometry(track, -halfW - apronW - 0.2, -2.2, 0.05);
  const deckGeoR = buildVerticalRibbonGeometry(track, halfW + apronW + 0.2, -2.2, 0.05);
  const deckMat = new THREE.MeshStandardMaterial({
    color: 0xcbd2d6,
    roughness: 0.82,
    side: THREE.DoubleSide,
  });
  group.add(new THREE.Mesh(deckGeoL, deckMat), new THREE.Mesh(deckGeoR, deckMat));
  disposables.push(deckMat, deckGeoL, deckGeoR);

  const barrierTex = createBarrierTexture();
  const barrierMat = new THREE.MeshStandardMaterial({
    map: barrierTex,
    roughness: 0.52,
    metalness: 0.16,
    side: THREE.DoubleSide,
  });
  const barrierL = buildVerticalRibbonGeometry(track, -halfW - apronW + 0.05, 0.0, 1.18, 12);
  const barrierR = buildVerticalRibbonGeometry(track, halfW + apronW - 0.05, 0.0, 1.18, 12);
  group.add(new THREE.Mesh(barrierL, barrierMat), new THREE.Mesh(barrierR, barrierMat));
  disposables.push(barrierTex, barrierMat, barrierL, barrierR);

  // Dark metallic upper rail cap + catch-fence posts + yellow track bollards
  const postGeo = new THREE.BoxGeometry(0.18, 1.55, 0.22);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x26323c, roughness: 0.48, metalness: 0.55 });
  const bollardGeo = new THREE.BoxGeometry(0.45, 0.45, 0.45);
  const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xe2e820 });
  disposables.push(postGeo, postMat, bollardGeo, lampGlowMat);

  const postStep = 7;
  const maxPosts = Math.floor(track.samples.length / postStep) * 2;
  const postInst = new THREE.InstancedMesh(postGeo, postMat, maxPosts);
  const bollardInst = new THREE.InstancedMesh(bollardGeo, lampGlowMat, Math.ceil(maxPosts / 4));
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  let bIdx = 0;

  for (let i = 0; i < track.samples.length; i += postStep) {
    const sp = track.samples[i];
    const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
    for (const side of [-1, 1]) {
      if (pIdx >= maxPosts) break;
      const bp = sp.pos
        .clone()
        .addScaledVector(sp.right, side * (halfW + apronW + 0.12))
        .addScaledVector(sp.up, 0.78);
      dummy.position.copy(bp);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postInst.setMatrixAt(pIdx++, dummy.matrix);

      // Iconic yellow corner bollard cubes spaced periodically along outer rail
      if (i % (postStep * 4) === 0 && bIdx < bollardInst.count) {
        const qp = sp.pos
          .clone()
          .addScaledVector(sp.right, side * (halfW + apronW + 0.14))
          .addScaledVector(sp.up, 1.48);
        dummy.position.copy(qp);
        dummy.updateMatrix();
        bollardInst.setMatrixAt(bIdx++, dummy.matrix);
      }
    }
  }
  postInst.instanceMatrix.needsUpdate = true;
  bollardInst.instanceMatrix.needsUpdate = true;
  group.add(postInst, bollardInst);

  // Curved Highway Streetlamps every ~65m
  const lampPoleGeo = new THREE.CylinderGeometry(0.09, 0.13, 8.8, 6);
  const lampArmGeo = new THREE.BoxGeometry(2.6, 0.12, 0.16);
  const lampStep = 26;
  const lampCount = Math.floor(track.samples.length / lampStep);
  const poleInst = new THREE.InstancedMesh(lampPoleGeo, postMat, lampCount);
  const armInst = new THREE.InstancedMesh(lampArmGeo, postMat, lampCount);
  let lIdx = 0;
  for (let i = 6; i < track.samples.length && lIdx < lampCount; i += lampStep) {
    const sp = track.samples[i];
    const side = i % (lampStep * 2) === 6 ? 1 : -1;
    const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);
    const base = sp.pos
      .clone()
      .addScaledVector(sp.right, side * (halfW + apronW + 0.5))
      .addScaledVector(sp.up, 4.4);
    dummy.position.copy(base);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(lIdx, dummy.matrix);

    const armPos = sp.pos
      .clone()
      .addScaledVector(sp.right, side * (halfW + apronW - 0.7))
      .addScaledVector(sp.up, 8.75);
    dummy.position.copy(armPos);
    dummy.updateMatrix();
    armInst.setMatrixAt(lIdx, dummy.matrix);
    lIdx++;
  }
  poleInst.instanceMatrix.needsUpdate = true;
  armInst.instanceMatrix.needsUpdate = true;
  group.add(poleInst, armInst);
  disposables.push(lampPoleGeo, lampArmGeo);

  // 9. Monaco Luxury Terraced Emerald-Glass Commit Towers + Lush Coastal Palm Trees!
  const glassTex = createEmeraldGlassTowerTexture(nightMode);
  const towerGlassMat = new THREE.MeshPhysicalMaterial({
    map: glassTex,
    color: 0xffffff,
    roughness: 0.24,
    metalness: 0.35,
    clearcoat: 0.7,
    clearcoatRoughness: 0.18,
    emissive: nightMode ? new THREE.Color(0x284542) : new THREE.Color(0x000000),
    emissiveIntensity: nightMode ? 0.65 : 0.0,
  });

  const towerSlabMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x263241 : 0xe9e4d7,
    roughness: 0.68,
    metalness: 0.06,
  });

  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xea3829 });
  disposables.push(glassTex, towerGlassMat, towerSlabMat, beaconMat);

  if (track.towers.length > 0) {
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    // Main glass shafts + stepped upper luxury tiers on taller towers
    const tallTowers = track.towers.filter((t) => t.height > 34);
    const totalShafts = track.towers.length + tallTowers.length;
    const shaftInst = new THREE.InstancedMesh(unitBox, towerGlassMat, totalShafts);
    shaftInst.castShadow = true;
    shaftInst.receiveShadow = true;

    // Cream concrete roof trims & terrace ledges
    const slabInst = new THREE.InstancedMesh(unitBox, towerSlabMat, totalShafts);
    const peakTowers = track.towers.filter((t) => t.level >= 4 || t.isPeak);
    const spireInst =
      peakTowers.length > 0 ? new THREE.InstancedMesh(unitBox, beaconMat, peakTowers.length) : null;

    const shade = new THREE.Color();
    let sIdx = 0;
    let spIdx = 0;

    for (const tw of track.towers) {
      // Push towers slightly outside the emerald apron + promenade sidewalk
      const sp = track.samples[Math.min(track.samples.length - 1, Math.floor(((tw.dayIndex + 0.5) / Math.max(1, track.profile.days.length)) * track.samples.length))];
      const pos = sp.pos.clone().addScaledVector(sp.right, tw.side * (halfW + apronW + 6.5 + tw.depth * 0.5));
      pos.y = sp.pos.y - 3.0;

      const baseH = tw.height > 34 ? tw.height * 0.68 : tw.height;
      dummy.position.set(pos.x, pos.y + baseH * 0.5, pos.z);
      dummy.rotation.set(0, tw.yaw, 0);
      dummy.scale.set(tw.width * 1.15, baseH, tw.depth * 1.15);
      dummy.updateMatrix();
      shaftInst.setMatrixAt(sIdx, dummy.matrix);

      // Subtle coastal glass tint variety scaled by commit level
      if (tw.isPeak) shade.setHex(0x8ff0c8);
      else if (tw.level === 4) shade.setHex(0xb4f0d8);
      else if (tw.level === 3) shade.setHex(0xd4f0e4);
      else shade.setHex(0xf2f7f5);
      shaftInst.setColorAt(sIdx, shade);

      // Cream concrete cornice roof cap
      dummy.position.set(pos.x, pos.y + baseH + 0.45, pos.z);
      dummy.scale.set(tw.width * 1.24, 0.9, tw.depth * 1.24);
      dummy.updateMatrix();
      slabInst.setMatrixAt(sIdx, dummy.matrix);
      sIdx++;

      // Stepped luxury terraced penthouse setback for tall commit days!
      if (tw.height > 34) {
        const upperH = tw.height * 0.36;
        dummy.position.set(pos.x, pos.y + baseH + upperH * 0.5, pos.z);
        dummy.rotation.set(0, tw.yaw, 0);
        dummy.scale.set(tw.width * 0.78, upperH, tw.depth * 0.78);
        dummy.updateMatrix();
        shaftInst.setMatrixAt(sIdx, dummy.matrix);
        shaftInst.setColorAt(sIdx, shade);

        dummy.position.set(pos.x, pos.y + baseH + upperH + 0.4, pos.z);
        dummy.scale.set(tw.width * 0.86, 0.85, tw.depth * 0.86);
        dummy.updateMatrix();
        slabInst.setMatrixAt(sIdx, dummy.matrix);
        sIdx++;
      }

      if (spireInst && (tw.level >= 4 || tw.isPeak) && spIdx < peakTowers.length) {
        const topY = tw.height > 34 ? pos.y + tw.height * 1.04 : pos.y + tw.height;
        dummy.position.set(pos.x, topY + (tw.isPeak ? 3.5 : 1.4), pos.z);
        dummy.rotation.set(0, tw.yaw, 0);
        dummy.scale.set(tw.isPeak ? 1.4 : 0.8, tw.isPeak ? 7.0 : 2.6, tw.isPeak ? 1.4 : 0.8);
        dummy.updateMatrix();
        spireInst.setMatrixAt(spIdx++, dummy.matrix);
      }
    }

    shaftInst.instanceMatrix.needsUpdate = true;
    if (shaftInst.instanceColor) shaftInst.instanceColor.needsUpdate = true;
    slabInst.instanceMatrix.needsUpdate = true;
    group.add(shaftInst, slabInst);
    if (spireInst) {
      spireInst.instanceMatrix.needsUpdate = true;
      group.add(spireInst);
    }
    disposables.push(unitBox);
  }

  // Lush 3D Coastal Palm Trees along the promenade next to commit towers!
  const { trunkGeo, canopyGeo } = buildPalmTreeParts();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.92 });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x2d6a3e,
    roughness: 0.76,
    side: THREE.DoubleSide,
  });
  disposables.push(trunkGeo, canopyGeo, trunkMat, canopyMat);

  const palmPositions: Array<{ pos: THREE.Vector3; yaw: number; scale: number }> = [];
  for (let i = 3; i < track.samples.length; i += 6) {
    const sp = track.samples[i];
    if (sp.isBridge) continue;
    const side = i % 12 === 3 ? -1 : 1;
    const p = sp.pos
      .clone()
      .addScaledVector(sp.right, side * (halfW + apronW + 3.2))
      .addScaledVector(sp.up, -0.2);
    palmPositions.push({
      pos: p,
      yaw: i * 1.37,
      scale: 0.92 + ((i * 7) % 5) * 0.12,
    });
  }
  if (palmPositions.length > 0) {
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, palmPositions.length);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, palmPositions.length);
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

  // 10. Colossal Sandy-Concrete Cable-Stayed Suspension Bridges (Days-Off Gaps!)
  const pylonMat = new THREE.MeshStandardMaterial({
    color: 0xe2ddd2,
    roughness: 0.62,
    metalness: 0.08,
  });
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0x24303c,
    roughness: 0.35,
    metalness: 0.65,
    emissive: new THREE.Color(0x0ea5e9),
    emissiveIntensity: nightMode ? 0.85 : 0.0,
  });
  disposables.push(pylonMat, cableMat);

  const pylonGeo = new THREE.BoxGeometry(2.2, 1, 2.6);
  const beamGeo = new THREE.BoxGeometry(1, 2.0, 2.0);
  const tipGeo = new THREE.BoxGeometry(2.4, 3.2, 2.8);
  const cableGeo = new THREE.CylinderGeometry(0.13, 0.13, 1, 6);
  disposables.push(pylonGeo, beamGeo, tipGeo, cableGeo);

  for (const br of track.bridges) {
    const spanSamples = br.endSample - br.startSample;
    const pylonFracs = br.lengthM > 220 ? [0.27, 0.73] : [0.5];

    for (const frac of pylonFracs) {
      const pIdxSample = Math.min(
        track.samples.length - 1,
        Math.round(br.startSample + spanSamples * frac)
      );
      const sp = track.samples[pIdxSample];
      const pylonH = Math.min(76, 42 + br.lengthM * 0.09);
      const baseElev = -4;
      const totalH = sp.pos.y + pylonH - baseElev;
      const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);

      const topPoints: THREE.Vector3[] = [];
      for (const side of [-1, 1]) {
        const colBase = sp.pos.clone().addScaledVector(sp.right, side * (halfW + apronW + 2.4));
        const col = new THREE.Mesh(pylonGeo, pylonMat);
        col.position.set(colBase.x, baseElev + totalH * 0.5, colBase.z);
        col.scale.set(1, totalH, 1);
        col.rotation.y = yaw;
        col.castShadow = true;
        group.add(col);

        // Iconic red-orange aviation cap on pylon peaks (matches git.gp!)
        const tip = new THREE.Mesh(tipGeo, beaconMat);
        tip.position.set(colBase.x, sp.pos.y + pylonH + 1.4, colBase.z);
        tip.rotation.y = yaw;
        group.add(tip);

        topPoints.push(new THREE.Vector3(colBase.x, sp.pos.y + pylonH - 2.0, colBase.z));
      }

      // Twin H-frame horizontal crossbeams
      for (const hFrac of [0.58, 0.92]) {
        const cross = new THREE.Mesh(beamGeo, pylonMat);
        cross.position.set(sp.pos.x, sp.pos.y + pylonH * hFrac, sp.pos.z);
        cross.scale.set(track.roadWidth + apronW * 2 + 5.2, 1, 1);
        cross.rotation.y = yaw;
        group.add(cross);
      }

      // Sweeping stay cables fanning to bridge deck
      const cableSpanSteps = Math.min(24, Math.max(7, Math.floor(spanSamples * 0.36)));
      const stride = Math.max(2, Math.floor(cableSpanSteps / 6));
      for (let off = stride; off <= cableSpanSteps; off += stride) {
        for (const dir of [-1, 1]) {
          const anchorIdx = pIdxSample + dir * off;
          if (anchorIdx < br.startSample || anchorIdx > br.endSample) continue;
          const asp = track.samples[anchorIdx];
          for (let sIdx = 0; sIdx < 2; sIdx++) {
            const side = sIdx === 0 ? -1 : 1;
            const anchorPos = asp.pos
              .clone()
              .addScaledVector(asp.right, side * (halfW + apronW + 0.35))
              .addScaledVector(asp.up, 1.15);
            const topPos = topPoints[sIdx];
            const diff = new THREE.Vector3().subVectors(anchorPos, topPos);
            const dist = diff.length();

            const cable = new THREE.Mesh(cableGeo, cableMat);
            cable.position.copy(topPos).addScaledVector(diff, 0.5);
            cable.scale.set(1, dist, 1);
            cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.clone().normalize());
            group.add(cable);
          }
        }
      }
    }
  }

  // 11. Charming Coastal Sailboats Floating on the Turquoise Bay!
  const boatHullGeo = new THREE.BoxGeometry(2.2, 1.1, 6.2);
  const sailGeo = new THREE.ConeGeometry(2.4, 9.2, 3);
  const hullMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
  const sailWhiteMat = new THREE.MeshStandardMaterial({ color: 0xfefce8, roughness: 0.65 });
  const sailRedMat = new THREE.MeshStandardMaterial({ color: 0xea3829, roughness: 0.65 });
  disposables.push(boatHullGeo, sailGeo, hullMat, sailWhiteMat, sailRedMat);

  const boatAnchors: Array<{ group: THREE.Group; baseY: number; phase: number }> = [];
  for (let b = 0; b < 22; b++) {
    const theta = (b / 22) * Math.PI * 2 + 0.2;
    const dist = track.bounds.radius * (b % 2 === 0 ? 1.38 : 0.42);
    const bx = track.bounds.center.x + Math.cos(theta) * dist;
    const bz = track.bounds.center.z + Math.sin(theta) * dist;

    // Skip if too close to any track sample
    let tooClose = false;
    for (let i = 0; i < track.samples.length; i += 25) {
      const p = track.samples[i].pos;
      if (Math.hypot(p.x - bx, p.z - bz) < 80) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const boat = new THREE.Group();
    const hull = new THREE.Mesh(boatHullGeo, hullMat);
    hull.position.y = 0.5;
    boat.add(hull);

    const sail = new THREE.Mesh(sailGeo, b % 3 === 0 ? sailRedMat : sailWhiteMat);
    sail.position.set(0, 5.4, 0.3);
    sail.scale.set(0.35, 1, 1.25);
    boat.add(sail);

    boat.position.set(bx, 0, bz);
    boat.rotation.y = theta + Math.PI * 0.5;
    group.add(boat);
    boatAnchors.push({ group: boat, baseY: 0, phase: b * 1.1 });
  }

  // 12. Overhead Steel Highway Gantries (Start/Finish, Dates, Bridges, Peak Day)
  const gantryPillarGeo = new THREE.BoxGeometry(0.62, 11.4, 0.62);
  const gantrySignGeo = new THREE.BoxGeometry(track.roadWidth + apronW * 1.4, 3.2, 0.36);
  const gantrySteelMat = new THREE.MeshStandardMaterial({ color: 0x161d26, roughness: 0.45, metalness: 0.65 });
  disposables.push(gantryPillarGeo, gantrySignGeo, gantrySteelMat);

  for (const g of track.gantries) {
    const sp = track.samples[g.sampleIndex];
    const gantryGroup = new THREE.Group();
    gantryGroup.position.copy(sp.pos);
    const basisX = new THREE.Vector3().crossVectors(sp.up, sp.tangent).normalize();
    const mat = new THREE.Matrix4().makeBasis(basisX, sp.up, sp.tangent);
    gantryGroup.quaternion.setFromRotationMatrix(mat);

    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(gantryPillarGeo, gantrySteelMat);
      leg.position.set(side * (halfW + apronW + 0.55), 5.7, 0);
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
    signMesh.position.set(0, 9.7, 0);
    gantryGroup.add(signMesh);

    group.add(gantryGroup);
    disposables.push(signTex, signMat);
  }

  // 13. High-Visibility Yellow/Dark Corner Chevron Boards
  const chevronTex = createChevronTexture();
  const chevronMat = new THREE.MeshBasicMaterial({ map: chevronTex, side: THREE.DoubleSide });
  const chevronGeo = new THREE.PlaneGeometry(4.6, 2.2);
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
        .addScaledVector(sp.up, 2.3);
      board.position.copy(pos);
      board.lookAt(pos.clone().addScaledVector(sp.tangent, -12));
      group.add(board);
    }
  }

  const applyNightMode = (night: boolean) => {
    const nVal = night ? 1 : 0;
    sky.uniforms.uNight.value = nVal;
    ocean.uniforms.uNight.value = nVal;

    // Refresh glass tower facade texture for warm lit night windows vs sunny coastal day
    const nextTex = createEmeraldGlassTowerTexture(night);
    if (towerGlassMat.map) towerGlassMat.map.dispose();
    towerGlassMat.map = nextTex;
    towerGlassMat.emissive.setHex(night ? 0x1b3a44 : 0x000000);
    towerGlassMat.emissiveIntensity = night ? 0.65 : 0.0;
    towerGlassMat.needsUpdate = true;

    towerSlabMat.color.setHex(night ? 0x263241 : 0xe9e4d7);
    landMat.color.setHex(night ? 0x132026 : 0xcbd5c8);
    cableMat.emissiveIntensity = night ? 0.95 : 0.0;
    lampGlowMat.color.setHex(night ? 0x38bdf8 : 0xe2e820);

    mountainMats[0].color.setHex(night ? 0x0d1b2a : 0x9eb8a8);
    mountainMats[1].color.setHex(night ? 0x081320 : 0xb7cabd);
  };

  applyNightMode(nightMode);

  const updateAnimation = (timeSec: number, carPos: THREE.Vector3) => {
    sky.uniforms.uTime.value = timeSec;
    ocean.uniforms.uTime.value = timeSec;
    sky.mesh.position.set(carPos.x, 0, carPos.z);

    // Gentle boat bobbing
    for (const b of boatAnchors) {
      b.group.position.y = b.baseY + Math.sin(timeSec * 1.4 + b.phase) * 0.22;
      b.group.rotation.z = Math.sin(timeSec * 1.1 + b.phase) * 0.045;
    }
  };

  return {
    group,
    skyUniforms: sky.uniforms,
    waterUniforms: ocean.uniforms,
    towerGlassMat,
    towerSlabMat,
    cableMat,
    beaconMat,
    lampGlowMat,
    mountainMats,
    updateAnimation,
    applyNightMode,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
