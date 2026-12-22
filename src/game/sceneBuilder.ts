import * as THREE from 'three';
import { TrackData } from '../types';

export interface BuiltCircuitWorld {
  group: THREE.Group;
  waterMesh: THREE.Mesh;
  towerMat: THREE.MeshStandardMaterial;
  towerAccentMat: THREE.MeshStandardMaterial;
  roadMat: THREE.MeshStandardMaterial;
  cableMat: THREE.MeshStandardMaterial;
  gantryGlowMats: THREE.MeshBasicMaterial[];
  groundMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function createAsphaltTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Matte architectural slate asphalt (#2e3338)
  ctx.fillStyle = '#2e3338';
  ctx.fillRect(0, 0, w, h);

  // Subtle mineral aggregate grain
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const v = Math.random() > 0.5 ? 'rgba(239,238,238,0.032)' : 'rgba(18,20,23,0.055)';
    ctx.fillStyle = v;
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle twin racing-line rubber wear bands
  ctx.fillStyle = 'rgba(20, 23, 27, 0.18)';
  ctx.fillRect(w * 0.25, 0, w * 0.14, h);
  ctx.fillRect(w * 0.61, 0, w * 0.14, h);

  // Crisp edge lines in temr.dev eggshell (#efeeee)
  ctx.fillStyle = 'rgba(239, 238, 238, 0.72)';
  ctx.fillRect(14, 0, 8, h);
  ctx.fillRect(w - 22, 0, 8, h);

  // Subtle architectural dashed centerline
  ctx.fillStyle = 'rgba(239, 238, 238, 0.34)';
  for (let y = 24; y < h; y += 128) {
    ctx.fillRect(w * 0.5 - 3, y, 6, 62);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createKerbTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Signature temr.dev wine-crimson (#873033) & warm clay (#efeeee) apex kerbs
  ctx.fillStyle = '#873033';
  ctx.fillRect(0, 0, 64, 128);
  ctx.fillStyle = '#efeeee';
  ctx.fillRect(0, 128, 64, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createTowerFacadeTexture(night: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = night ? '#232830' : '#dad7d5';
  ctx.fillRect(0, 0, 256, 512);

  // Subtle architectural concrete panel seams
  ctx.strokeStyle = night ? 'rgba(255,255,255,0.05)' : 'rgba(46,51,56,0.09)';
  ctx.lineWidth = 2;
  for (let y = 0; y < 512; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  // Delicate architectural window slits
  for (let row = 0; row < 16; row++) {
    for (let col = 0; col < 6; col++) {
      const lit = (row * 17 + col * 31) % 7 < 3;
      if (night) {
        ctx.fillStyle = lit ? 'rgba(239, 232, 224, 0.58)' : 'rgba(14, 17, 21, 0.72)';
      } else {
        ctx.fillStyle = lit ? 'rgba(46, 51, 56, 0.24)' : 'rgba(78, 84, 90, 0.12)';
      }
      ctx.fillRect(16 + col * 38, row * 32 + 8, 22, 16);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createStartFinishTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const cols = 16;
  const rows = 4;
  const cw = 512 / cols;
  const ch = 128 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#efeeee' : '#2e3338';
      ctx.fillRect(c * cw, r * ch, cw, ch);
    }
  }
  // Crimson leading edge line
  ctx.fillStyle = '#873033';
  ctx.fillRect(0, 0, 512, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGantrySignTexture(
  title: string,
  subtitle: string,
  kind: 'start' | 'month' | 'bridge' | 'peak'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 224;
  const ctx = canvas.getContext('2d')!;

  // Matte deep charcoal architectural panel
  ctx.fillStyle = '#25292e';
  ctx.fillRect(0, 0, 1024, 224);

  // Hairline border
  ctx.strokeStyle = 'rgba(239, 238, 238, 0.2)';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 1008, 208);

  // Signature wine-crimson bar on left & bottom for start/bridge/peak
  const accentColor = kind === 'month' ? '#7c828a' : '#873033';
  ctx.fillStyle = accentColor;
  ctx.fillRect(8, 8, 16, 208);
  ctx.fillRect(8, 204, 1008, 12);

  // Title
  ctx.fillStyle = '#efeeee';
  ctx.font = '500 58px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 518, 88);

  // Subtitle
  ctx.fillStyle = kind === 'month' ? '#b0b5bc' : '#e0a5a7';
  ctx.font = '400 32px "IBM Plex Mono", monospace';
  ctx.fillText(subtitle, 518, 154);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createChevronTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2e3338';
  ctx.fillRect(0, 0, 256, 128);

  // Crisp wine-crimson & eggshell chevrons
  ctx.fillStyle = '#873033';
  for (let i = 0; i < 3; i++) {
    const ox = 28 + i * 76;
    ctx.beginPath();
    ctx.moveTo(ox, 20);
    ctx.lineTo(ox + 34, 20);
    ctx.lineTo(ox + 64, 64);
    ctx.lineTo(ox + 34, 108);
    ctx.lineTo(ox, 108);
    ctx.lineTo(ox + 30, 64);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Constructs a continuous ribbon mesh along the closed circuit samples.
 */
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
    // CCW outward (+up) winding: right x tangent = +up
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds vertical ribbon wall (used for deck side skirts & continuous guardrails).
 */
function buildVerticalRibbonGeometry(
  track: TrackData,
  lateralOffset: number,
  yBottom: number,
  yTop: number
): THREE.BufferGeometry {
  const samples = track.samples;
  const N = samples.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= N; i++) {
    const sp = samples[i % N];
    const pB = sp.pos
      .clone()
      .addScaledVector(sp.right, lateralOffset)
      .addScaledVector(sp.up, yBottom);
    const pT = sp.pos
      .clone()
      .addScaledVector(sp.right, lateralOffset)
      .addScaledVector(sp.up, yTop);
    positions.push(pB.x, pB.y, pB.z, pT.x, pT.y, pT.z);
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
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildCircuitWorld(track: TrackData, nightMode: boolean): BuiltCircuitWorld {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const gantryGlowMats: THREE.MeshBasicMaterial[] = [];

  const halfW = track.roadWidth * 0.5;

  // 1. Calm reflecting ocean plane at y = 0 + vast matte editorial ground terrain beneath non-bridge zones
  const waterGeo = new THREE.PlaneGeometry(track.bounds.radius * 8, track.bounds.radius * 8);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x0e131a : 0xdadce0,
    roughness: 0.18,
    metalness: 0.45,
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.set(track.bounds.center.x, 0, track.bounds.center.z);
  waterMesh.receiveShadow = true;
  group.add(waterMesh);
  disposables.push(waterGeo, waterMat);

  // Subtle architectural grid rings on ground/water horizon
  const groundMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x191d23 : 0xe7e5e4,
    roughness: 0.94,
    metalness: 0.02,
  });
  disposables.push(groundMat);

  // Sculpted island pads beneath non-bridge sections so bridges dramatically cross open water bays!
  const islandStep = 24;
  const islandGeo = new THREE.CylinderGeometry(42, 54, 4.5, 10);
  const islandPositions: Array<{ x: number; y: number; z: number; sx: number; sz: number }> = [];
  for (let i = 0; i < track.samples.length; i += islandStep) {
    const sp = track.samples[i];
    if (sp.isBridge) continue;
    // Keep slightly clear of bridge endpoints so water visibly cuts underneath bridges
    const prevSp = track.samples[(i - 12 + track.samples.length) % track.samples.length];
    const nextSp = track.samples[(i + 12) % track.samples.length];
    if (prevSp.isBridge || nextSp.isBridge) continue;
    islandPositions.push({
      x: sp.pos.x,
      y: Math.min(sp.pos.y - 2.6, 2.2),
      z: sp.pos.z,
      sx: 1.0 + (i % 3) * 0.18,
      sz: 1.0 + ((i + 1) % 3) * 0.18,
    });
  }
  if (islandPositions.length > 0) {
    const islandInst = new THREE.InstancedMesh(islandGeo, groundMat, islandPositions.length);
    islandInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    islandPositions.forEach((p, idx) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.set(p.sx, 1, p.sz);
      dummy.rotation.set(0, idx * 0.6, 0);
      dummy.updateMatrix();
      islandInst.setMatrixAt(idx, dummy.matrix);
    });
    islandInst.instanceMatrix.needsUpdate = true;
    group.add(islandInst);
    disposables.push(islandGeo);
  }

  // 2. Main Asphalt Track Ribbon
  const asphaltTex = createAsphaltTexture();
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughness: 0.82,
    metalness: 0.08,
  });
  const roadGeo = buildTrackRibbonGeometry(track, -halfW, halfW, 0, 22);
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);
  disposables.push(asphaltTex, roadMat, roadGeo);

  // Start / Finish Checkered Strip right at s = 0
  const startTex = createStartFinishTexture();
  const startMat = new THREE.MeshStandardMaterial({
    map: startTex,
    roughness: 0.65,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const startGeo = buildTrackRibbonGeometry(
    track,
    -halfW + 0.35,
    halfW - 0.35,
    0.03,
    6,
    (idx) => idx < 2
  );
  const startMesh = new THREE.Mesh(startGeo, startMat);
  group.add(startMesh);
  disposables.push(startTex, startMat, startGeo);

  // 3. Signature Crimson & Eggshell Apex Kerbs (left & right shoulders on corners)
  const kerbTex = createKerbTexture();
  const kerbMat = new THREE.MeshStandardMaterial({
    map: kerbTex,
    roughness: 0.72,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const leftKerbGeo = buildTrackRibbonGeometry(
    track,
    -halfW - 0.95,
    -halfW + 0.35,
    0.035,
    5.0,
    (idx) => Math.abs(track.samples[idx].curvature) > 0.0022
  );
  const rightKerbGeo = buildTrackRibbonGeometry(
    track,
    halfW - 0.35,
    halfW + 0.95,
    0.035,
    5.0,
    (idx) => Math.abs(track.samples[idx].curvature) > 0.0022
  );
  group.add(new THREE.Mesh(leftKerbGeo, kerbMat), new THREE.Mesh(rightKerbGeo, kerbMat));
  disposables.push(kerbTex, kerbMat, leftKerbGeo, rightKerbGeo);

  // 4. Architectural Viaduct Deck Side Skirts & Underside
  const deckMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x24282f : 0xd6d4d2,
    roughness: 0.78,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  const skirtL = buildVerticalRibbonGeometry(track, -halfW - 1.15, -1.5, 0.05);
  const skirtR = buildVerticalRibbonGeometry(track, halfW + 1.15, -1.5, 0.05);
  const shoulderL = buildTrackRibbonGeometry(track, -halfW - 1.15, -halfW, -0.02, 20);
  const shoulderR = buildTrackRibbonGeometry(track, halfW, halfW + 1.15, -0.02, 20);
  group.add(
    new THREE.Mesh(skirtL, deckMat),
    new THREE.Mesh(skirtR, deckMat),
    new THREE.Mesh(shoulderL, deckMat),
    new THREE.Mesh(shoulderR, deckMat)
  );
  disposables.push(deckMat, skirtL, skirtR, shoulderL, shoulderR);

  // 5. Continuous Architectural Guardrails + Instanced Support Posts
  const railMat = new THREE.MeshStandardMaterial({
    color: nightMode ? 0x4b515a : 0xcbc9c7,
    roughness: 0.45,
    metalness: 0.35,
    side: THREE.DoubleSide,
  });
  const railL = buildVerticalRibbonGeometry(track, -halfW - 1.05, 0.38, 0.96);
  const railR = buildVerticalRibbonGeometry(track, halfW + 1.05, 0.38, 0.96);
  group.add(new THREE.Mesh(railL, railMat), new THREE.Mesh(railR, railMat));
  disposables.push(railMat, railL, railR);

  const postGeo = new THREE.BoxGeometry(0.16, 1.05, 0.16);
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x3b4047,
    roughness: 0.6,
    metalness: 0.4,
  });
  const postStep = 6;
  const postCount = Math.floor(track.samples.length / postStep) * 2;
  const postInst = new THREE.InstancedMesh(postGeo, postMat, postCount);
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (let i = 0; i < track.samples.length; i += postStep) {
    const sp = track.samples[i];
    for (const side of [-1, 1]) {
      if (pIdx >= postCount) break;
      const p = sp.pos.clone().addScaledVector(sp.right, side * (halfW + 1.1)).addScaledVector(sp.up, 0.5);
      dummy.position.copy(p);
      dummy.rotation.set(0, Math.atan2(sp.tangent.x, sp.tangent.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postInst.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  postInst.instanceMatrix.needsUpdate = true;
  group.add(postInst);
  disposables.push(postGeo, postMat);

  // 6. Commit Skyline Towers (InstancedMesh for crisp 60-120fps)
  const facadeTex = createTowerFacadeTexture(nightMode);
  const towerMat = new THREE.MeshStandardMaterial({
    map: facadeTex,
    color: 0xffffff,
    roughness: 0.65,
    metalness: 0.12,
    emissive: nightMode ? new THREE.Color(0x2d323b) : new THREE.Color(0x000000),
    emissiveIntensity: nightMode ? 0.55 : 0.0,
  });

  const towerAccentMat = new THREE.MeshStandardMaterial({
    color: 0x873033,
    roughness: 0.35,
    metalness: 0.25,
    emissive: new THREE.Color(0x873033),
    emissiveIntensity: nightMode ? 0.65 : 0.1,
  });

  if (track.towers.length > 0) {
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const towerInst = new THREE.InstancedMesh(boxGeo, towerMat, track.towers.length);
    towerInst.castShadow = true;
    towerInst.receiveShadow = true;

    const crownTowers = track.towers.filter((t) => t.level >= 3 || t.isPeak);
    const crownInst =
      crownTowers.length > 0
        ? new THREE.InstancedMesh(boxGeo, towerAccentMat, crownTowers.length)
        : null;

    const colorTmp = new THREE.Color();
    let cIdx = 0;

    track.towers.forEach((tw, idx) => {
      // Base monolith
      dummy.position.set(tw.pos.x, tw.pos.y + tw.height * 0.5, tw.pos.z);
      dummy.rotation.set(0, tw.yaw, 0);
      dummy.scale.set(tw.width, tw.height, tw.depth);
      dummy.updateMatrix();
      towerInst.setMatrixAt(idx, dummy.matrix);

      // Subtle architectural shade gradation based on commit level
      if (tw.isPeak) {
        colorTmp.setHex(0x4e545a);
      } else if (tw.level === 4) {
        colorTmp.setHex(0xb8b5b3);
      } else if (tw.level === 3) {
        colorTmp.setHex(0xcbc8c6);
      } else if (tw.level === 2) {
        colorTmp.setHex(0xdcdad8);
      } else {
        colorTmp.setHex(0xe8e6e5);
      }
      towerInst.setColorAt(idx, colorTmp);

      // Wine-crimson architectural cap / crown on high-activity towers
      if (crownInst && (tw.level >= 3 || tw.isPeak)) {
        const capH = tw.isPeak ? 6.5 : 2.2;
        dummy.position.set(tw.pos.x, tw.pos.y + tw.height + capH * 0.5, tw.pos.z);
        dummy.rotation.set(0, tw.yaw, 0);
        dummy.scale.set(tw.width * (tw.isPeak ? 0.55 : 0.94), capH, tw.depth * (tw.isPeak ? 0.55 : 0.94));
        dummy.updateMatrix();
        crownInst.setMatrixAt(cIdx++, dummy.matrix);
      }
    });

    towerInst.instanceMatrix.needsUpdate = true;
    if (towerInst.instanceColor) towerInst.instanceColor.needsUpdate = true;
    group.add(towerInst);
    if (crownInst) {
      crownInst.instanceMatrix.needsUpdate = true;
      group.add(crownInst);
    }
    disposables.push(boxGeo);
  }
  disposables.push(facadeTex, towerMat, towerAccentMat);

  // 7. Cable-Stayed Suspension Bridges for "Days Off" Gaps!
  const pylonMat = new THREE.MeshStandardMaterial({
    color: 0x2e3338,
    roughness: 0.48,
    metalness: 0.35,
  });
  const cableMat = new THREE.MeshStandardMaterial({
    color: 0x873033,
    roughness: 0.3,
    metalness: 0.3,
    emissive: new THREE.Color(0x873033),
    emissiveIntensity: nightMode ? 0.75 : 0.14,
  });
  disposables.push(pylonMat, cableMat);

  const pylonGeo = new THREE.BoxGeometry(1.5, 1, 1.8);
  const beamGeo = new THREE.BoxGeometry(1, 1.4, 1.4);
  const cableGeo = new THREE.CylinderGeometry(0.11, 0.11, 1, 6);
  disposables.push(pylonGeo, beamGeo, cableGeo);

  for (const br of track.bridges) {
    const spanSamples = br.endSample - br.startSample;
    const pylonFracs = br.lengthM > 220 ? [0.28, 0.72] : [0.5];

    for (const frac of pylonFracs) {
      const pSampleIdx = Math.min(
        track.samples.length - 1,
        Math.round(br.startSample + spanSamples * frac)
      );
      const sp = track.samples[pSampleIdx];
      const pylonH = Math.min(68, 34 + br.lengthM * 0.085);
      const baseElev = -2;
      const totalH = sp.pos.y + pylonH - baseElev;
      const yaw = Math.atan2(sp.tangent.x, sp.tangent.z);

      // Left & right twin columns rising from ocean floor up above road
      const topPoints: THREE.Vector3[] = [];
      for (const side of [-1, 1]) {
        const col = new THREE.Mesh(pylonGeo, pylonMat);
        const colBase = sp.pos.clone().addScaledVector(sp.right, side * (halfW + 2.2));
        col.position.set(colBase.x, baseElev + totalH * 0.5, colBase.z);
        col.scale.set(1, totalH, 1);
        col.rotation.y = yaw;
        col.castShadow = true;
        group.add(col);

        topPoints.push(new THREE.Vector3(colBase.x, sp.pos.y + pylonH - 2.5, colBase.z));
      }

      // Upper architectural crossbeam
      const crossBeam = new THREE.Mesh(beamGeo, pylonMat);
      crossBeam.position.set(sp.pos.x, sp.pos.y + pylonH - 3.5, sp.pos.z);
      crossBeam.scale.set(track.roadWidth + 6, 1, 1);
      crossBeam.rotation.y = yaw;
      group.add(crossBeam);

      // Crimson stay cables fanning symmetrically to bridge deck
      const cableSpanSteps = Math.min(18, Math.max(6, Math.floor(spanSamples * 0.34)));
      const stride = Math.max(2, Math.floor(cableSpanSteps / 5));
      for (let off = stride; off <= cableSpanSteps; off += stride) {
        for (const dir of [-1, 1]) {
          const anchorIdx = pSampleIdx + dir * off;
          if (anchorIdx < br.startSample || anchorIdx > br.endSample) continue;
          const asp = track.samples[anchorIdx];
          for (let sIdx = 0; sIdx < 2; sIdx++) {
            const side = sIdx === 0 ? -1 : 1;
            const anchorPos = asp.pos
              .clone()
              .addScaledVector(asp.right, side * (halfW + 1.1))
              .addScaledVector(asp.up, 0.9);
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

  // 8. Overhead Highway Gantries (Start/Finish, Dates, Bridges, Peak Day)
  const gantryPillarGeo = new THREE.BoxGeometry(0.55, 11.2, 0.55);
  const gantrySignGeo = new THREE.BoxGeometry(track.roadWidth + 1.6, 3.1, 0.32);
  disposables.push(gantryPillarGeo, gantrySignGeo);

  for (const g of track.gantries) {
    const sp = track.samples[g.sampleIndex];
    const gantryGroup = new THREE.Group();
    gantryGroup.position.copy(sp.pos);
    const basisX = new THREE.Vector3().crossVectors(sp.up, sp.tangent).normalize();
    const mat = new THREE.Matrix4().makeBasis(basisX, sp.up, sp.tangent);
    gantryGroup.quaternion.setFromRotationMatrix(mat);

    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(gantryPillarGeo, pylonMat);
      leg.position.set(side * (halfW + 1.45), 5.6, 0);
      leg.castShadow = true;
      gantryGroup.add(leg);
    }

    const signTex = createGantrySignTexture(g.title, g.subtitle, g.kind);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });
    gantryGlowMats.push(signMat);
    const frameMat = pylonMat;
    // Apply sign texture on both front (-Z when approaching!) and back (+Z) faces
    const signMesh = new THREE.Mesh(gantrySignGeo, [
      frameMat,
      frameMat,
      frameMat,
      frameMat,
      signMat,
      signMat,
    ]);
    signMesh.position.set(0, 9.6, 0);
    gantryGroup.add(signMesh);

    group.add(gantryGroup);
    disposables.push(signTex, signMat);
  }

  // 9. Corner Chevron Boards on sharp turns
  const chevronTex = createChevronTexture();
  const chevronMat = new THREE.MeshBasicMaterial({ map: chevronTex, side: THREE.DoubleSide });
  const chevronGeo = new THREE.PlaneGeometry(4.4, 2.1);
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
        .addScaledVector(sp.right, outsideSide * (halfW + 2.4))
        .addScaledVector(sp.up, 2.2);
      board.position.copy(pos);
      // Face oncoming driver
      board.lookAt(pos.clone().addScaledVector(sp.tangent, -10));
      group.add(board);
    }
  }

  return {
    group,
    waterMesh,
    towerMat,
    towerAccentMat,
    roadMat,
    cableMat,
    gantryGlowMats,
    groundMat,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
