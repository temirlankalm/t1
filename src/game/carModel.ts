import * as THREE from 'three';

export interface FormulaCarRig {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  frontLeftPivot: THREE.Group;
  frontRightPivot: THREE.Group;
  wheels: THREE.Object3D[];
  drsFlapPivot: THREE.Group;
  helmetGroup: THREE.Group;
  brakeLightMat: THREE.MeshStandardMaterial;
  brakeDiscMats: THREE.MeshStandardMaterial[];
  exhaustGlowMat: THREE.MeshBasicMaterial;
  exhaustFlameMesh: THREE.Mesh;
  exhaustFlameMat: THREE.MeshBasicMaterial;
  headlights: THREE.SpotLight[];
  headlightGlows: THREE.Mesh[];
}

function createCarbonTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0e1116';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.fillStyle = ((x + y) / 8) % 2 === 0 ? '#181c23' : '#0b0e12';
      ctx.fillRect(x, y, 4, 4);
      ctx.fillStyle = ((x + y) / 8) % 2 === 0 ? '#12161c' : '#1e232b';
      ctx.fillRect(x + 4, y + 4, 4, 4);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRearWingDecalTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Deep satin exposed carbon plate
  ctx.fillStyle = '#0e1117';
  ctx.fillRect(0, 0, 1024, 256);

  // Subtle top & bottom Scuderia crimson precision trim
  ctx.fillStyle = '#d41212';
  ctx.fillRect(0, 0, 1024, 10);
  ctx.fillRect(0, 246, 1024, 10);

  // Minimalist diagonal motorsport accent ticks
  const drawTicks = (startX: number) => {
    ctx.fillStyle = '#e5241b';
    for (let i = 0; i < 2; i++) {
      const x = startX + i * 38;
      ctx.beginPath();
      ctx.moveTo(x + 18, 66);
      ctx.lineTo(x + 34, 66);
      ctx.lineTo(x + 16, 190);
      ctx.lineTo(x, 190);
      ctx.closePath();
      ctx.fill();
    }
  };
  drawTicks(140);
  drawTicks(810);

  // Crisp pure "T1" emblem
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 162px "Unbounded", "Space Grotesk", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T1', 512, 132);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createNoseBadgeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 512);

  // Subtle dark-carbon racing shield
  ctx.fillStyle = '#0e1117';
  ctx.beginPath();
  ctx.roundRect(48, 120, 160, 118, 22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 72px "Unbounded", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T1', 128, 182);

  // Crisp narrow white centerline pinstripe
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillRect(122, 268, 12, 210);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createTireSidewallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#111317';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(128, 128, 108, 0, Math.PI * 2);
  ctx.stroke();

  // Iconic Pirelli P-Zero Soft crimson sidewall arcs
  ctx.strokeStyle = '#e5241b';
  ctx.lineWidth = 9;
  for (let a = 0; a < 2; a++) {
    const start = a * Math.PI + 0.35;
    ctx.beginPath();
    ctx.arc(128, 128, 92, start, start + Math.PI * 0.64);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(248, 250, 252, 0.88)';
  ctx.lineWidth = 5;
  for (let a = 0; a < 2; a++) {
    const start = a * Math.PI + 0.08;
    ctx.beginPath();
    ctx.arc(128, 128, 92, start, start + 0.17);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 256, 32, 128, 256, 134);
  grad.addColorStop(0, 'rgba(3, 5, 9, 0.84)');
  grad.addColorStop(0.55, 'rgba(3, 5, 9, 0.44)');
  grad.addColorStop(1, 'rgba(3, 5, 9, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);
  return new THREE.CanvasTexture(c);
}

/**
 * Photorealistic 18-inch F1 slick wheel with sculpted tire shoulder, Pirelli Soft sidewall,
 * 10-spoke gunmetal forged magnesium rim, crimson Brembo brake caliper, and heat-glowing carbon rotor.
 */
function buildRealisticWheel(
  radius: number,
  width: number,
  tireMat: THREE.Material,
  sidewallMat: THREE.Material,
  rimMat: THREE.Material,
  caliperMat: THREE.Material,
  brakeDiscMat: THREE.MeshStandardMaterial,
  isGhost: boolean
): THREE.Group {
  const wheelGroup = new THREE.Group();

  const hw = width * 0.5;
  const rimR = radius * 0.62;
  const shoulderR = radius * 0.95;
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(rimR, -hw),
    new THREE.Vector2(shoulderR, -hw),
    new THREE.Vector2(radius, -hw * 0.72),
    new THREE.Vector2(radius * 1.005, 0),
    new THREE.Vector2(radius, hw * 0.72),
    new THREE.Vector2(shoulderR, hw),
    new THREE.Vector2(rimR, hw),
  ];

  const tireGeo = new THREE.LatheGeometry(profile, 36);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMesh = new THREE.Mesh(tireGeo, tireMat);
  tireMesh.castShadow = !isGhost;
  wheelGroup.add(tireMesh);

  if (!isGhost) {
    const discGeo = new THREE.RingGeometry(rimR * 0.97, radius * 0.955, 36);
    const outerDisc = new THREE.Mesh(discGeo, sidewallMat);
    outerDisc.rotation.y = Math.PI / 2;
    outerDisc.position.x = hw * 0.992;
    wheelGroup.add(outerDisc);

    const innerDisc = new THREE.Mesh(discGeo, sidewallMat);
    innerDisc.rotation.y = -Math.PI / 2;
    innerDisc.position.x = -hw * 0.992;
    wheelGroup.add(innerDisc);
  }

  const hubGeo = new THREE.CylinderGeometry(rimR * 0.98, rimR * 0.98, width * 0.88, 28);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, rimMat);
  wheelGroup.add(hub);

  if (!isGhost) {
    // Glowing carbon-ceramic brake rotor
    const rotorGeo = new THREE.CylinderGeometry(rimR * 0.82, rimR * 0.82, 0.06, 24);
    rotorGeo.rotateZ(Math.PI / 2);
    const rotor = new THREE.Mesh(rotorGeo, brakeDiscMat);
    wheelGroup.add(rotor);

    // 10-spoke magnesium aero spokes
    const spokeGeo = new THREE.BoxGeometry(width * 0.95, rimR * 1.86, 0.022);
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.Mesh(spokeGeo, rimMat);
      sp.rotation.x = (i / 5) * Math.PI;
      wheelGroup.add(sp);
    }

    // Center-lock wheel nut
    const nutGeo = new THREE.CylinderGeometry(0.05, 0.062, width * 1.03, 14);
    nutGeo.rotateZ(Math.PI / 2);
    const nut = new THREE.Mesh(nutGeo, caliperMat);
    wheelGroup.add(nut);
  }

  return wheelGroup;
}

/**
 * Builds a photorealistic 2026 Ground-Effect Scuderia-Crimson Formula 1 car branded pure "T1":
 * - Deep saturated Rosso Corsa clearcoat paint (low metalness so bright skies stay crisp highlights, never salmon-pink!)
 * - Rich exposed woven carbon-fiber floor, Venturi diffuser, halo, wishbones, wing elements & cockpit
 * - Tapered sleek monocoque & undercut sidepods, animated DRS upper wing flap, leaning helmet,
 *   glowing carbon brake rotors, and titanium exhaust backfire flame!
 */
export function buildFormulaCar(isGhost = false): FormulaCarRig {
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const carbonTex = isGhost ? null : createCarbonTexture();

  // Ultra-pure Scuderia Ferrari Rosso Corsa (zero G/B bleed + calibrated clearcoat so ACES Filmic stays deep crimson!)
  const paintMat = isGhost
    ? new THREE.MeshPhysicalMaterial({
        color: 0x38bdf8,
        roughness: 0.16,
        metalness: 0.1,
        transparent: true,
        opacity: 0.34,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.65,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0xa80004,
        roughness: 0.28,
        metalness: 0.1,
        clearcoat: 0.42,
        clearcoatRoughness: 0.16,
        reflectivity: 0.65,
        envMapIntensity: 0.32,
      });

  // Deeper crimson accent for sidepod shadow & endplate contrast
  const paintDarkMat = isGhost
    ? paintMat
    : new THREE.MeshPhysicalMaterial({
        color: 0x7a0003,
        roughness: 0.3,
        metalness: 0.12,
        clearcoat: 0.38,
        clearcoatRoughness: 0.18,
        envMapIntensity: 0.28,
      });

  const whiteAccentMat = isGhost
    ? paintMat
    : new THREE.MeshPhysicalMaterial({
        color: 0xf8fafc,
        roughness: 0.22,
        metalness: 0.04,
        clearcoat: 0.7,
        envMapIntensity: 0.45,
      });

  const carbonMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x0284c7,
        roughness: 0.35,
        transparent: true,
        opacity: 0.26,
      })
    : new THREE.MeshStandardMaterial({
        color: 0x151920,
        map: carbonTex,
        roughness: 0.46,
        metalness: 0.18,
        envMapIntensity: 0.5,
      });

  const darkMetalMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0x2c3340,
        roughness: 0.28,
        metalness: 0.82,
        envMapIntensity: 0.7,
      });

  const chromeMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.18,
        metalness: 0.94,
        envMapIntensity: 0.9,
      });

  const tcamYellowMat = isGhost
    ? paintMat
    : new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        roughness: 0.3,
        metalness: 0.08,
        emissive: 0xca8a04,
        emissiveIntensity: 0.12,
      });

  const tireMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0x111317,
        roughness: 0.88,
        metalness: 0.04,
        envMapIntensity: 0.35,
      });

  const sidewallTex = isGhost ? null : createTireSidewallTexture();
  const sidewallMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        map: sidewallTex,
        roughness: 0.76,
        metalness: 0.05,
        envMapIntensity: 0.35,
      });

  const rimMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0x1e242e,
        roughness: 0.26,
        metalness: 0.86,
        envMapIntensity: 0.75,
      });

  const caliperMat = isGhost
    ? paintMat
    : new THREE.MeshStandardMaterial({
        color: 0xdc2626,
        roughness: 0.28,
        metalness: 0.35,
      });

  const brakeDiscMats: THREE.MeshStandardMaterial[] = [];
  for (let i = 0; i < 4; i++) {
    brakeDiscMats.push(
      new THREE.MeshStandardMaterial({
        color: 0x262b33,
        roughness: 0.42,
        metalness: 0.7,
        emissive: new THREE.Color(0xff4500),
        emissiveIntensity: 0,
      })
    );
  }

  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xff1e1e,
    emissive: 0xff1a1a,
    emissiveIntensity: isGhost ? 0.4 : 1.0,
    roughness: 0.15,
  });

  const exhaustGlowMat = new THREE.MeshBasicMaterial({
    color: isGhost ? 0x38bdf8 : 0x120e0c,
  });

  // Deep realistic ground contact shadow under the floor
  if (!isGhost) {
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.75, 5.75),
      new THREE.MeshBasicMaterial({
        map: createContactShadowTexture(),
        transparent: true,
        depthWrite: false,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(0, 0.025, 0.06);
    root.add(shadowPlane);
  }

  // 1. Carbon Ground-Effect Venturi Floor & Integrated Rear Diffuser
  const floorGeo = new THREE.BoxGeometry(1.76, 0.068, 3.72);
  const floor = new THREE.Mesh(floorGeo, carbonMat);
  floor.position.set(0, 0.135, -0.02);
  floor.castShadow = !isGhost;
  floor.receiveShadow = !isGhost;
  chassisGroup.add(floor);

  for (const side of [-1, 1]) {
    // Floor edge aero wing & scroll
    const floorEdge = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 2.38), carbonMat);
    floorEdge.position.set(side * 0.88, 0.175, -0.08);
    chassisGroup.add(floorEdge);

    // Subtle crimson floor edge trim stripe
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.032, 2.15), paintMat);
    trim.position.set(side * 0.906, 0.19, -0.06);
    chassisGroup.add(trim);
  }

  // Sleek low-slung rear diffuser tucked cleanly into the floor
  const diffuserMain = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.19, 0.48), carbonMat);
  diffuserMain.position.set(0, 0.21, -1.94);
  diffuserMain.rotation.x = -0.26;
  chassisGroup.add(diffuserMain);

  for (let i = -2; i <= 2; i++) {
    const strake = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.18, 0.36), darkMetalMat);
    strake.position.set(i * 0.21, 0.195, -2.02);
    chassisGroup.add(strake);
  }

  // Sculpted carbon rear crash attenuator + vertical FIA LED rain light
  const crashBox = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.21, 0.42), carbonMat);
  crashBox.position.set(0, 0.33, -2.02);
  chassisGroup.add(crashBox);

  const rainLight = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.135, 0.035), brakeLightMat);
  rainLight.position.set(0, 0.33, -2.235);
  chassisGroup.add(rainLight);

  // 2. Smoothly Sculpted High-Segment Central Monocoque, Nosecone & Engine Cover
  const monoShape = new THREE.Shape();
  monoShape.moveTo(-1.88, 0.21);
  monoShape.lineTo(2.44, 0.18);
  monoShape.quadraticCurveTo(2.64, 0.22, 2.48, 0.31);
  monoShape.quadraticCurveTo(1.85, 0.44, 1.18, 0.56);
  monoShape.quadraticCurveTo(0.84, 0.65, 0.62, 0.67);
  monoShape.lineTo(-0.08, 0.66);
  monoShape.quadraticCurveTo(-0.14, 0.96, -0.26, 0.98);
  monoShape.quadraticCurveTo(-0.94, 0.94, -1.74, 0.56);
  monoShape.quadraticCurveTo(-1.92, 0.44, -1.94, 0.28);
  monoShape.closePath();

  const monoGeo = new THREE.ExtrudeGeometry(monoShape, {
    depth: 0.42,
    curveSegments: 22,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.095,
    bevelSegments: 8,
  });
  monoGeo.translate(0, 0, -0.21);
  monoGeo.rotateY(-Math.PI / 2);

  // Sculpt true aerodynamic F1 needle-nose taper (+Z) and "coke-bottle" rear engine waist (-Z)!
  {
    const posAttr = monoGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      let scaleX = 1.0;
      if (z > 0.65) {
        const t = THREE.MathUtils.clamp((z - 0.65) / 1.95, 0, 1);
        scaleX = THREE.MathUtils.lerp(1.0, 0.34, Math.pow(t, 1.15));
      } else if (z < -0.35) {
        const t = THREE.MathUtils.clamp((-0.35 - z) / 1.6, 0, 1);
        scaleX = THREE.MathUtils.lerp(1.0, 0.42, Math.pow(t, 1.25));
      }
      // Also pinch top of engine cover smoothly toward the airbox spine
      const topPinch = y > 0.66 && z < 0.1 ? THREE.MathUtils.lerp(1.0, 0.62, (y - 0.66) / 0.38) : 1.0;
      posAttr.setX(i, x * scaleX * topPinch);
    }
    posAttr.needsUpdate = true;
    monoGeo.computeVertexNormals();
  }

  const monocoque = new THREE.Mesh(monoGeo, paintMat);
  monocoque.castShadow = !isGhost;
  monocoque.receiveShadow = !isGhost;
  chassisGroup.add(monocoque);

  // Sleek exposed carbon nose tip cap matching tapered nose
  const noseTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.34), carbonMat);
  noseTip.position.set(0, 0.23, 2.44);
  noseTip.rotation.x = 0.14;
  chassisGroup.add(noseTip);

  // Crisp T1 nose shield & thin white racing pinstripe (replaces wide beige stripe!)
  if (!isGhost) {
    const noseBadgeTex = createNoseBadgeTexture();
    const noseBadge = new THREE.Mesh(
      new THREE.PlaneGeometry(0.24, 0.48),
      new THREE.MeshBasicMaterial({ map: noseBadgeTex, transparent: true, polygonOffset: true, polygonOffsetFactor: -1 })
    );
    noseBadge.position.set(0, 0.46, 1.66);
    noseBadge.rotation.x = -Math.PI / 2 + 0.19;
    chassisGroup.add(noseBadge);
  }

  // Dark carbon roll-hoop airbox intake behind helmet
  const airboxHole = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.17, 0.14), carbonMat);
  airboxHole.position.set(0, 0.92, -0.17);
  chassisGroup.add(airboxHole);

  // Sleek shark-fin dorsal blade with dark carbon edge
  const finShape = new THREE.Shape();
  finShape.moveTo(-1.7, 0.56);
  finShape.lineTo(-0.42, 0.97);
  finShape.lineTo(-1.58, 0.87);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.024, bevelEnabled: false });
  finGeo.translate(0, 0, -0.012);
  finGeo.rotateY(-Math.PI / 2);
  const sharkFin = new THREE.Mesh(finGeo, paintDarkMat);
  chassisGroup.add(sharkFin);

  // Broadcast Neon-Yellow T-Cam on roll hoop
  const tcamStem = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.13, 0.065), carbonMat);
  tcamStem.position.set(0, 1.05, -0.25);
  chassisGroup.add(tcamStem);
  const tcamBar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.048, 0.08), tcamYellowMat);
  tcamBar.position.set(0, 1.12, -0.25);
  chassisGroup.add(tcamBar);

  // 3. Smooth Sculpted Ferrari-Style Undercut Sidepods (tapered "coke-bottle" waist!)
  const podShape = new THREE.Shape();
  podShape.moveTo(-1.52, 0.25);
  podShape.lineTo(0.76, 0.26);
  podShape.quadraticCurveTo(0.86, 0.45, 0.64, 0.59);
  podShape.quadraticCurveTo(0.2, 0.64, -0.24, 0.61);
  podShape.quadraticCurveTo(-1.02, 0.52, -1.56, 0.34);
  podShape.closePath();

  const podGeo = new THREE.ExtrudeGeometry(podShape, {
    depth: 0.34,
    curveSegments: 18,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.075,
    bevelSegments: 6,
  });
  podGeo.translate(0, 0, -0.17);
  podGeo.rotateY(-Math.PI / 2);

  // Taper rear of each sidepod cleanly into the rear floor ("coke-bottle" undercut)
  {
    const posAttr = podGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      if (z < -0.1) {
        const t = THREE.MathUtils.clamp((-0.1 - z) / 1.5, 0, 1);
        posAttr.setX(i, x * THREE.MathUtils.lerp(1.0, 0.48, Math.pow(t, 1.3)));
      }
    }
    posAttr.needsUpdate = true;
    podGeo.computeVertexNormals();
  }

  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(podGeo, paintMat);
    pod.position.set(side * 0.54, 0, 0);
    pod.rotation.y = side * 0.085;
    pod.castShadow = !isGhost;
    pod.receiveShadow = !isGhost;
    chassisGroup.add(pod);

    // Recessed carbon radiator inlet mouth
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.1), carbonMat);
    intake.position.set(side * 0.55, 0.43, 0.76);
    intake.rotation.y = -side * 0.14;
    chassisGroup.add(intake);

    // Sidepod cooling gill louvres
    const louvre = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.014, 0.78), carbonMat);
    louvre.position.set(side * 0.53, 0.615, -0.34);
    louvre.rotation.x = 0.08;
    chassisGroup.add(louvre);

    // Aero wing mirror on twin carbon vanes
    const mirrorStalk = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.032), carbonMat);
    mirrorStalk.position.set(side * 0.45, 0.68, 0.56);
    chassisGroup.add(mirrorStalk);
    const mirrorHead = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.06, 0.082), paintMat);
    mirrorHead.position.set(side * 0.57, 0.71, 0.55);
    chassisGroup.add(mirrorHead);

    // Carbon floor bargeboard vane
    const barge = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.24, 0.5), carbonMat);
    barge.position.set(side * 0.84, 0.29, 0.68);
    chassisGroup.add(barge);
  }

  // 4. Full Carbon Double-Wishbone Suspension Arms + Pushrods (4 Corners)
  const addWishbone = (p1: THREE.Vector3, p2: THREE.Vector3, radius = 0.02) => {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 6), carbonMat);
    cyl.position.copy(mid);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    chassisGroup.add(cyl);
  };

  for (const side of [-1, 1]) {
    addWishbone(new THREE.Vector3(side * 0.22, 0.48, 1.72), new THREE.Vector3(side * 0.92, 0.42, 1.56));
    addWishbone(new THREE.Vector3(side * 0.22, 0.46, 1.32), new THREE.Vector3(side * 0.92, 0.42, 1.56));
    addWishbone(new THREE.Vector3(side * 0.22, 0.24, 1.66), new THREE.Vector3(side * 0.92, 0.26, 1.56));
    addWishbone(new THREE.Vector3(side * 0.22, 0.24, 1.34), new THREE.Vector3(side * 0.92, 0.26, 1.56));
    addWishbone(new THREE.Vector3(side * 0.22, 0.46, -1.25), new THREE.Vector3(side * 0.90, 0.44, -1.52));
    addWishbone(new THREE.Vector3(side * 0.2, 0.44, -1.78), new THREE.Vector3(side * 0.90, 0.44, -1.52));
    addWishbone(new THREE.Vector3(side * 0.22, 0.24, -1.32), new THREE.Vector3(side * 0.90, 0.27, -1.52));
    addWishbone(new THREE.Vector3(side * 0.2, 0.24, -1.76), new THREE.Vector3(side * 0.90, 0.27, -1.52));
  }

  // 5. Titanium Central Exhaust Pipe + Animated Backfire Flame Cone
  const exhaustOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.12, 0.42, 20), chromeMat);
  exhaustOuter.rotation.x = Math.PI / 2;
  exhaustOuter.position.set(0, 0.52, -1.96);
  chassisGroup.add(exhaustOuter);

  const exhaustInner = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.12, 16), exhaustGlowMat);
  exhaustInner.rotation.x = Math.PI / 2;
  exhaustInner.position.set(0, 0.52, -2.14);
  chassisGroup.add(exhaustInner);

  const exhaustFlameMat = new THREE.MeshBasicMaterial({
    color: 0xff8c24,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flameGeo = new THREE.ConeGeometry(0.09, 0.65, 12);
  flameGeo.rotateX(-Math.PI / 2);
  const exhaustFlameMesh = new THREE.Mesh(flameGeo, exhaustFlameMat);
  exhaustFlameMesh.position.set(0, 0.52, -2.48);
  exhaustFlameMesh.visible = false;
  chassisGroup.add(exhaustFlameMesh);

  // 6. Cockpit Recess, Leaning Helmet & Curved 3D Halo
  const cockpitHole = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.86), carbonMat);
  cockpitHole.position.set(0, 0.64, 0.22);
  chassisGroup.add(cockpitHole);

  const helmetGroup = new THREE.Group();
  helmetGroup.position.set(0, 0.72, 0.14);
  chassisGroup.add(helmetGroup);

  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.18, 22, 18), whiteAccentMat);
  helmet.position.set(0, 0.07, 0);
  helmet.scale.set(0.94, 1.0, 1.12);
  helmetGroup.add(helmet);

  const helmetStripe = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.175, 0.33), paintMat);
  helmetStripe.position.set(0, 0.15, -0.02);
  helmetGroup.add(helmetStripe);

  const visorMat = isGhost
    ? darkMetalMat
    : new THREE.MeshPhysicalMaterial({
        color: 0x0b1220,
        roughness: 0.05,
        metalness: 0.95,
        clearcoat: 1.0,
      });
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.186, 18, 14, -0.75, 1.5, 1.0, 0.58), visorMat);
  visor.position.set(0, 0.08, 0.02);
  helmetGroup.add(visor);

  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.26, 0.72, -0.05),
    new THREE.Vector3(-0.24, 0.85, 0.34),
    new THREE.Vector3(0, 0.87, 0.62),
    new THREE.Vector3(0.24, 0.85, 0.34),
    new THREE.Vector3(0.26, 0.72, -0.05),
  ]);
  const haloMesh = new THREE.Mesh(new THREE.TubeGeometry(haloCurve, 28, 0.03, 10, false), carbonMat);
  chassisGroup.add(haloMesh);

  const haloCenterPost = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.03, 0.31, 10), carbonMat);
  haloCenterPost.position.set(0, 0.73, 0.67);
  haloCenterPost.rotation.x = 0.42;
  chassisGroup.add(haloCenterPost);

  // 7. Sculpted Multi-Element Carbon + Crimson Front Wing
  const fwMain = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.04, 0.42), carbonMat);
  fwMain.position.set(0, 0.145, 2.38);
  fwMain.castShadow = !isGhost;
  chassisGroup.add(fwMain);

  const fwFlap1 = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.035, 0.22), paintMat);
  fwFlap1.position.set(0, 0.2, 2.24);
  fwFlap1.rotation.x = 0.24;
  chassisGroup.add(fwFlap1);

  const fwFlap2 = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.03, 0.15), carbonMat);
  fwFlap2.position.set(0, 0.255, 2.13);
  fwFlap2.rotation.x = 0.32;
  chassisGroup.add(fwFlap2);

  for (const side of [-1, 1]) {
    const fEnd = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.29, 0.56), paintMat);
    fEnd.position.set(side * 1.03, 0.25, 2.34);
    chassisGroup.add(fEnd);

    const fPylon = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.16, 0.3), carbonMat);
    fPylon.position.set(side * 0.13, 0.22, 2.22);
    chassisGroup.add(fPylon);
  }

  // 8. Sleek Rear Wing with Animated DRS Flap (`T1`)
  const wingDecalTex = isGhost ? null : createRearWingDecalTexture();

  const beamWing = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.036, 0.2), carbonMat);
  beamWing.position.set(0, 0.54, -2.08);
  beamWing.rotation.x = 0.14;
  chassisGroup.add(beamWing);

  // Central swan-neck carbon rear wing pylon
  const swanPylon = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.62, 0.22), carbonMat);
  swanPylon.position.set(0, 0.8, -1.94);
  swanPylon.rotation.x = -0.14;
  chassisGroup.add(swanPylon);

  const rwLower = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.05, 0.32), carbonMat);
  rwLower.position.set(0, 0.92, -2.05);
  rwLower.castShadow = !isGhost;
  chassisGroup.add(rwLower);

  const drsFlapPivot = new THREE.Group();
  drsFlapPivot.position.set(0, 1.22, -2.13);
  chassisGroup.add(drsFlapPivot);

  const rwBackplate = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.31, 0.058), carbonMat);
  rwBackplate.position.set(0, -0.13, 0);
  rwBackplate.castShadow = !isGhost;
  drsFlapPivot.add(rwBackplate);

  if (!isGhost && wingDecalTex) {
    const decalMat = new THREE.MeshBasicMaterial({ map: wingDecalTex });
    const decalPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.46, 0.295), decalMat);
    decalPlane.position.set(0, -0.13, -0.032);
    decalPlane.rotation.y = Math.PI;
    drsFlapPivot.add(decalPlane);
  }

  const drsActuator = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.16, 0.13), carbonMat);
  drsActuator.position.set(0, 0.02, 0.055);
  drsFlapPivot.add(drsActuator);

  // Curved sculpted crimson rear-wing endplates
  const endShape = new THREE.Shape();
  endShape.moveTo(-2.22, 0.52);
  endShape.lineTo(-1.82, 0.58);
  endShape.quadraticCurveTo(-1.76, 0.94, -1.78, 1.26);
  endShape.lineTo(-2.22, 1.26);
  endShape.closePath();
  const endGeo = new THREE.ExtrudeGeometry(endShape, {
    depth: 0.044,
    curveSegments: 12,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 3,
  });
  endGeo.translate(0, 0, -0.022);
  endGeo.rotateY(-Math.PI / 2);

  for (const side of [-1, 1]) {
    const endPlate = new THREE.Mesh(endGeo, paintMat);
    endPlate.position.set(side * 0.75, 0, 0);
    endPlate.castShadow = !isGhost;
    chassisGroup.add(endPlate);
  }

  // 9. Wide Sculpted Pirelli Slick Wheels + Glowing Carbon Brake Discs
  const wheels: THREE.Object3D[] = [];
  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(0.95, 0.36, 1.56);
  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(-0.95, 0.36, 1.56);
  root.add(frontLeftPivot, frontRightPivot);

  const flWheel = buildRealisticWheel(0.36, 0.36, tireMat, sidewallMat, rimMat, caliperMat, brakeDiscMats[0], isGhost);
  const frWheel = buildRealisticWheel(0.36, 0.36, tireMat, sidewallMat, rimMat, caliperMat, brakeDiscMats[1], isGhost);
  frontLeftPivot.add(flWheel);
  frontRightPivot.add(frWheel);
  wheels.push(flWheel, frWheel);

  const rlWheel = buildRealisticWheel(0.39, 0.47, tireMat, sidewallMat, rimMat, caliperMat, brakeDiscMats[2], isGhost);
  rlWheel.position.set(0.94, 0.39, -1.52);
  const rrWheel = buildRealisticWheel(0.39, 0.47, tireMat, sidewallMat, rimMat, caliperMat, brakeDiscMats[3], isGhost);
  rrWheel.position.set(-0.94, 0.39, -1.52);
  root.add(rlWheel, rrWheel);
  wheels.push(rlWheel, rrWheel);

  // 10. Night Mode LED Headlights
  const headlights: THREE.SpotLight[] = [];
  const headlightGlows: THREE.Mesh[] = [];
  if (!isGhost) {
    for (const side of [-1, 1]) {
      const glow = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xf8fafc })
      );
      glow.position.set(side * 0.32, 0.35, 1.98);
      glow.visible = false;
      chassisGroup.add(glow);
      headlightGlows.push(glow);

      const spot = new THREE.SpotLight(0xf8fafc, 0, 145, Math.PI / 4.2, 0.5, 1.25);
      spot.position.set(side * 0.32, 0.45, 2.02);
      spot.target.position.set(side * 0.45, 0.0, 32);
      chassisGroup.add(spot);
      chassisGroup.add(spot.target);
      headlights.push(spot);
    }
  }

  return {
    root,
    chassisGroup,
    frontLeftPivot,
    frontRightPivot,
    wheels,
    drsFlapPivot,
    helmetGroup,
    brakeLightMat,
    brakeDiscMats,
    exhaustGlowMat,
    exhaustFlameMesh,
    exhaustFlameMat,
    headlights,
    headlightGlows,
  };
}
