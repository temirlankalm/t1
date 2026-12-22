import * as THREE from 'three';

export interface FormulaCarRig {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  frontLeftPivot: THREE.Group;
  frontRightPivot: THREE.Group;
  wheels: THREE.Object3D[];
  brakeLightMat: THREE.MeshStandardMaterial;
  exhaustGlowMat: THREE.MeshBasicMaterial;
  headlights: THREE.SpotLight[];
  headlightGlows: THREE.Mesh[];
}

function createCarbonTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#181b20';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.fillStyle = ((x + y) / 8) % 2 === 0 ? '#23272e' : '#121519';
      ctx.fillRect(x, y, 4, 4);
      ctx.fillStyle = ((x + y) / 8) % 2 === 0 ? '#1b1f25' : '#282d35';
      ctx.fillRect(x + 4, y + 4, 4, 4);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRearWingDecalTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Matte carbon backing
  ctx.fillStyle = '#161a20';
  ctx.fillRect(0, 0, 1024, 256);

  // Subtle top crimson pinstripe
  ctx.fillStyle = '#ea3829';
  ctx.fillRect(0, 0, 1024, 16);
  ctx.fillRect(0, 242, 1024, 14);

  // Signature slanted racing stripes ///  T1  ///
  const drawSlashes = (startX: number) => {
    ctx.fillStyle = '#ea3829';
    for (let i = 0; i < 3; i++) {
      const x = startX + i * 38;
      ctx.beginPath();
      ctx.moveTo(x + 22, 54);
      ctx.lineTo(x + 44, 54);
      ctx.lineTo(x + 24, 202);
      ctx.lineTo(x + 2, 202);
      ctx.closePath();
      ctx.fill();
    }
  };
  drawSlashes(76);
  drawSlashes(812);

  // Crisp bold racing typography: T1 · GP
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'italic 900 164px "Barlow Condensed", "Impact", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T1 · GP', 512, 136);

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

  ctx.fillStyle = '#15171b';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle rubber sheen ring
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(128, 128, 102, 0, Math.PI * 2);
  ctx.stroke();

  // Iconic Pirelli-style white/crimson segmented sidewall arc markings
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(128, 128, 94, -0.55, 0.55);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(128, 128, 94, Math.PI - 0.55, Math.PI + 0.55);
  ctx.stroke();

  ctx.strokeStyle = '#ea3829';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(128, 128, 80, 0.9, 2.24);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(128, 128, 80, Math.PI + 0.9, Math.PI + 2.24);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 256, 20, 128, 256, 230);
  grad.addColorStop(0, 'rgba(6, 10, 14, 0.78)');
  grad.addColorStop(0.55, 'rgba(6, 10, 14, 0.48)');
  grad.addColorStop(0.85, 'rgba(6, 10, 14, 0.14)');
  grad.addColorStop(1, 'rgba(6, 10, 14, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);
  return new THREE.CanvasTexture(c);
}

/**
 * Builds a realistic sculpted wide F1 slick wheel using LatheGeometry + multi-spoke alloy rim + brake caliper.
 */
function buildRealisticWheel(
  radius: number,
  width: number,
  tireMat: THREE.Material,
  sidewallMat: THREE.Material,
  rimMat: THREE.Material,
  caliperMat: THREE.Material,
  isGhost: boolean
): THREE.Group {
  const wheelGroup = new THREE.Group();

  // Rounded-shoulder F1 slick tire profile via LatheGeometry (revolved around Y, then rotated Z by PI/2)
  const hw = width * 0.5;
  const rimR = radius * 0.57;
  const shoulderR = radius * 0.94;
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(rimR, -hw),
    new THREE.Vector2(shoulderR, -hw),
    new THREE.Vector2(radius, -hw * 0.76),
    new THREE.Vector2(radius * 1.005, 0),
    new THREE.Vector2(radius, hw * 0.76),
    new THREE.Vector2(shoulderR, hw),
    new THREE.Vector2(rimR, hw),
  ];

  const tireGeo = new THREE.LatheGeometry(profile, 28);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMesh = new THREE.Mesh(tireGeo, tireMat);
  tireMesh.castShadow = !isGhost;
  wheelGroup.add(tireMesh);

  // Sidewall branding discs (inner & outer)
  if (!isGhost) {
    const discGeo = new THREE.RingGeometry(rimR * 0.96, radius * 0.95, 28);
    const outerDisc = new THREE.Mesh(discGeo, sidewallMat);
    outerDisc.rotation.y = Math.PI / 2;
    outerDisc.position.x = hw * 0.99;
    wheelGroup.add(outerDisc);

    const innerDisc = new THREE.Mesh(discGeo, sidewallMat);
    innerDisc.rotation.y = -Math.PI / 2;
    innerDisc.position.x = -hw * 0.99;
    wheelGroup.add(innerDisc);
  }

  // Deep-dish alloy barrel & multi-spoke rim
  const hubGeo = new THREE.CylinderGeometry(rimR * 0.98, rimR * 0.98, width * 0.88, 22);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, rimMat);
  wheelGroup.add(hub);

  if (!isGhost) {
    const spokeGeo = new THREE.BoxGeometry(width * 0.96, rimR * 1.82, 0.036);
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.Mesh(spokeGeo, rimMat);
      sp.rotation.x = (i / 5) * Math.PI;
      wheelGroup.add(sp);
    }

    // Center-lock anodized nut
    const nutGeo = new THREE.CylinderGeometry(0.055, 0.065, width * 1.01, 12);
    nutGeo.rotateZ(Math.PI / 2);
    const nut = new THREE.Mesh(nutGeo, caliperMat);
    wheelGroup.add(nut);
  }

  return wheelGroup;
}

/**
 * Builds a high-detail, sculpted, clearcoat-reflective modern Formula 1 car inspired directly by git.gp,
 * branded T1 (Temir 1). Car faces +Z in local coordinates.
 */
export function buildFormulaCar(isGhost = false): FormulaCarRig {
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const carbonTex = isGhost ? null : createCarbonTexture();

  // Signature glossy scarlet-vermilion F1 clearcoat paint (catches sky HDRI reflections!)
  const paintMat = isGhost
    ? new THREE.MeshPhysicalMaterial({
        color: 0x38bdf8,
        roughness: 0.18,
        metalness: 0.1,
        transparent: true,
        opacity: 0.34,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.55,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0xc22014,
        roughness: 0.22,
        metalness: 0.22,
        clearcoat: 1.0,
        clearcoatRoughness: 0.1,
        reflectivity: 0.88,
        envMapIntensity: 0.85,
      });

  const whiteAccentMat = isGhost
    ? paintMat
    : new THREE.MeshPhysicalMaterial({
        color: 0xf4f6f8,
        roughness: 0.24,
        metalness: 0.08,
        clearcoat: 0.85,
      });

  const carbonMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x0284c7,
        roughness: 0.35,
        transparent: true,
        opacity: 0.26,
      })
    : new THREE.MeshStandardMaterial({
        color: 0x22262c,
        map: carbonTex,
        roughness: 0.42,
        metalness: 0.32,
      });

  const darkMetalMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0x4b5563,
        roughness: 0.26,
        metalness: 0.86,
      });

  const chromeMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0xd1d5db,
        roughness: 0.14,
        metalness: 0.95,
      });

  const tireMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x0369a1,
        transparent: true,
        opacity: 0.32,
      })
    : new THREE.MeshStandardMaterial({
        color: 0x16181c,
        roughness: 0.72,
        metalness: 0.12,
      });

  const sidewallTex = isGhost ? null : createTireSidewallTexture();
  const sidewallMat = isGhost
    ? tireMat
    : new THREE.MeshStandardMaterial({
        map: sidewallTex,
        roughness: 0.65,
        metalness: 0.1,
      });

  const tCamMat = isGhost
    ? paintMat
    : new THREE.MeshStandardMaterial({
        color: 0xd9f932,
        emissive: 0x84cc16,
        emissiveIntensity: 0.25,
        roughness: 0.3,
      });

  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xff2b2b,
    emissive: 0xff2222,
    emissiveIntensity: isGhost ? 0.9 : 0.65,
    roughness: 0.15,
  });

  const exhaustGlowMat = new THREE.MeshBasicMaterial({
    color: 0x3b1e16,
  });

  // 0. Grounded Soft Ambient-Occlusion Contact Shadow
  if (!isGhost) {
    const shadowTex = createContactShadowTexture();
    const shadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.85, 5.45),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
      })
    );
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.set(0, 0.03, 0.05);
    root.add(shadowMesh);
  }

  // 1. Sculpted Carbon Floor & Venturi Undertray
  const floorShape = new THREE.Shape();
  floorShape.moveTo(-0.56, 1.35);
  floorShape.lineTo(0.56, 1.35);
  floorShape.lineTo(0.86, 0.55);
  floorShape.lineTo(0.84, -1.25);
  floorShape.lineTo(0.62, -2.02);
  floorShape.lineTo(-0.62, -2.02);
  floorShape.lineTo(-0.84, -1.25);
  floorShape.lineTo(-0.86, 0.55);
  floorShape.closePath();

  const floorGeo = new THREE.ExtrudeGeometry(floorShape, {
    depth: 0.075,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  floorGeo.rotateX(Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, carbonMat);
  floorMesh.position.set(0, 0.16, 0);
  floorMesh.castShadow = !isGhost;
  floorMesh.receiveShadow = !isGhost;
  chassisGroup.add(floorMesh);

  // 2. Detailed Multi-Strake Carbon Rear Diffuser (Iconic back view detail!)
  const diffRoof = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.06, 0.52), carbonMat);
  diffRoof.position.set(0, 0.25, -2.02);
  diffRoof.rotation.x = -0.26;
  chassisGroup.add(diffRoof);

  for (const xStrake of [-0.52, -0.32, -0.12, 0.12, 0.32, 0.52]) {
    const strake = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.22, 0.56), carbonMat);
    strake.position.set(xStrake, 0.18, -2.0);
    chassisGroup.add(strake);
  }

  // Rear Crash Structure Box + Pulsing Rain/Brake LED Strip
  const crashBox = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.52), carbonMat);
  crashBox.position.set(0, 0.34, -2.06);
  chassisGroup.add(crashBox);

  const rainLight = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.04), brakeLightMat);
  rainLight.position.set(0, 0.34, -2.33);
  chassisGroup.add(rainLight);

  // 3. Sculpted Aerodynamic Monocoque Nose & Dorsal Engine Cover (Smooth curved ExtrudeGeometry!)
  const bodyProfile = new THREE.Shape();
  // Drawn in (z, y) plane -> rotated around Y to align along Z
  bodyProfile.moveTo(2.45, 0.22); // nose tip bottom
  bodyProfile.quadraticCurveTo(1.75, 0.18, 0.7, 0.18);
  bodyProfile.lineTo(-1.88, 0.24); // rear gearbox bottom
  bodyProfile.lineTo(-1.92, 0.54); // tail exhaust zone
  bodyProfile.quadraticCurveTo(-1.35, 0.72, -0.75, 0.96); // sweeping engine cover spine
  bodyProfile.lineTo(-0.18, 0.98); // airbox crest
  bodyProfile.quadraticCurveTo(0.0, 0.72, 0.58, 0.65); // cockpit rim
  bodyProfile.quadraticCurveTo(1.45, 0.56, 2.38, 0.3); // sleek drooping F1 nose cone
  bodyProfile.quadraticCurveTo(2.5, 0.26, 2.45, 0.22);

  const monoGeo = new THREE.ExtrudeGeometry(bodyProfile, {
    depth: 0.42,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.09,
    bevelSegments: 5,
  });
  // ExtrudeGeometry extrudes along +Z, with shape in X,Y. Rotate Y by -PI/2 so shape X -> +Z!
  monoGeo.translate(0, 0, -0.21);
  monoGeo.rotateY(-Math.PI / 2);
  const monocoque = new THREE.Mesh(monoGeo, paintMat);
  monocoque.castShadow = !isGhost;
  monocoque.receiveShadow = !isGhost;
  chassisGroup.add(monocoque);

  // Sleek white center nose livery accent stripe
  const noseAccent = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.03, 1.55), whiteAccentMat);
  noseAccent.position.set(0, 0.52, 1.48);
  noseAccent.rotation.x = 0.14;
  chassisGroup.add(noseAccent);

  // Shark-fin dorsal aero blade behind airbox
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.22, 0.96);
  finShape.lineTo(-1.45, 0.88);
  finShape.lineTo(-1.55, 0.66);
  finShape.lineTo(-0.25, 0.74);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.03, bevelEnabled: false });
  finGeo.translate(0, 0, -0.015);
  finGeo.rotateY(-Math.PI / 2);
  const sharkFin = new THREE.Mesh(finGeo, paintMat);
  chassisGroup.add(sharkFin);

  // Roll Hoop Airbox Intake & Iconic Neon-Yellow Broadcast T-Cam!
  const airbox = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.34, 14), carbonMat);
  airbox.rotation.x = Math.PI / 2;
  airbox.position.set(0, 0.94, -0.22);
  chassisGroup.add(airbox);

  const tCamStalk = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.08), carbonMat);
  tCamStalk.position.set(0, 1.07, -0.18);
  chassisGroup.add(tCamStalk);

  const tCamPod = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.055, 0.11), tCamMat);
  tCamPod.position.set(0, 1.13, -0.18);
  chassisGroup.add(tCamPod);

  // 4. Sculpted Curved Sidepods (Coca-Cola bottle aerodynamic taper!)
  const podShape = new THREE.Shape();
  podShape.moveTo(0.72, 0.16);
  podShape.lineTo(-1.35, 0.24);
  podShape.quadraticCurveTo(-1.05, 0.64, -0.25, 0.64);
  podShape.quadraticCurveTo(0.45, 0.62, 0.78, 0.5);
  podShape.lineTo(0.72, 0.16);

  const podGeo = new THREE.ExtrudeGeometry(podShape, {
    depth: 0.34,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.08,
    bevelSegments: 4,
  });
  podGeo.translate(0, 0, -0.17);
  podGeo.rotateY(-Math.PI / 2);

  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(podGeo, paintMat);
    pod.position.set(side * 0.51, 0, 0);
    // Subtle inward rear taper for sleek F1 waist
    pod.rotation.y = side * 0.07;
    pod.castShadow = !isGhost;
    pod.receiveShadow = !isGhost;
    chassisGroup.add(pod);

    // Dark carbon radiator intake scoop on front of sidepod
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.1), carbonMat);
    intake.position.set(side * 0.56, 0.42, 0.74);
    intake.rotation.y = -side * 0.14;
    chassisGroup.add(intake);

    // Side aerodynamic mirror on slender stalk
    const mirrorStalk = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.025, 0.04), carbonMat);
    mirrorStalk.position.set(side * 0.46, 0.68, 0.56);
    chassisGroup.add(mirrorStalk);
    const mirrorHead = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.07, 0.09), paintMat);
    mirrorHead.position.set(side * 0.57, 0.71, 0.55);
    chassisGroup.add(mirrorHead);

    // Side carbon aero bargeboard vanes
    const barge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.28, 0.52), carbonMat);
    barge.position.set(side * 0.84, 0.3, 0.65);
    chassisGroup.add(barge);
  }

  // 5. Chrome / Titanium Central Rear Exhaust Pipe (Distinctive focal point from chase cam!)
  const exhaustOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.13, 0.44, 18), chromeMat);
  exhaustOuter.rotation.x = Math.PI / 2;
  exhaustOuter.position.set(0, 0.52, -1.96);
  chassisGroup.add(exhaustOuter);

  const exhaustInner = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.12, 16), exhaustGlowMat);
  exhaustInner.rotation.x = Math.PI / 2;
  exhaustInner.position.set(0, 0.52, -2.14);
  chassisGroup.add(exhaustInner);

  // 6. Cockpit Recess, Driver Helmet & Curved 3D TubeGeometry Halo
  const cockpitHole = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.88), carbonMat);
  cockpitHole.position.set(0, 0.64, 0.22);
  chassisGroup.add(cockpitHole);

  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.185, 18, 14), whiteAccentMat);
  helmet.position.set(0, 0.78, 0.14);
  helmet.scale.set(0.95, 1.0, 1.12);
  chassisGroup.add(helmet);

  const visor = new THREE.Mesh(
    new THREE.SphereGeometry(0.19, 14, 10, -0.7, 1.4, 1.0, 0.6),
    darkMetalMat
  );
  visor.position.set(0, 0.79, 0.16);
  chassisGroup.add(visor);

  // Authentic curved 3D Halo arch
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.27, 0.72, -0.05),
    new THREE.Vector3(-0.25, 0.86, 0.34),
    new THREE.Vector3(0, 0.88, 0.62),
    new THREE.Vector3(0.25, 0.86, 0.34),
    new THREE.Vector3(0.27, 0.72, -0.05),
  ]);
  const haloGeo = new THREE.TubeGeometry(haloCurve, 24, 0.032, 10, false);
  const haloMesh = new THREE.Mesh(haloGeo, carbonMat);
  chassisGroup.add(haloMesh);

  const haloCenterPost = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.32, 10), carbonMat);
  haloCenterPost.position.set(0, 0.74, 0.68);
  haloCenterPost.rotation.x = 0.42;
  chassisGroup.add(haloCenterPost);

  // 7. Sculpted Multi-Element Front Wing
  const fwMain = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.045, 0.44), carbonMat);
  fwMain.position.set(0, 0.15, 2.38);
  fwMain.castShadow = !isGhost;
  chassisGroup.add(fwMain);

  const fwFlap1 = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.04, 0.24), paintMat);
  fwFlap1.position.set(0, 0.21, 2.24);
  fwFlap1.rotation.x = 0.24;
  chassisGroup.add(fwFlap1);

  const fwFlap2 = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.035, 0.18), whiteAccentMat);
  fwFlap2.position.set(0, 0.27, 2.13);
  fwFlap2.rotation.x = 0.32;
  chassisGroup.add(fwFlap2);

  for (const side of [-1, 1]) {
    const fEnd = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.3, 0.56), paintMat);
    fEnd.position.set(side * 1.03, 0.26, 2.34);
    chassisGroup.add(fEnd);

    const fPylon = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.32), carbonMat);
    fPylon.position.set(side * 0.14, 0.22, 2.22);
    chassisGroup.add(fPylon);
  }

  // 8. Signature Tall Rear Wing Assembly (`/// T1 · GP ///`)
  const wingDecalTex = isGhost ? null : createRearWingDecalTexture();

  // Lower beam wing
  const beamWing = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.04, 0.22), carbonMat);
  beamWing.position.set(0, 0.54, -2.08);
  beamWing.rotation.x = 0.14;
  chassisGroup.add(beamWing);

  // Twin curved swan-neck central mounting pylons
  for (const side of [-1, 1]) {
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.58, 0.18), carbonMat);
    pylon.position.set(side * 0.16, 0.78, -1.98);
    pylon.rotation.x = -0.14;
    chassisGroup.add(pylon);
  }

  // Upper rear wing mainplane + DRS flap
  const rwLower = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.06, 0.34), carbonMat);
  rwLower.position.set(0, 0.94, -2.06);
  rwLower.castShadow = !isGhost;
  chassisGroup.add(rwLower);

  const rwBackplate = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.36, 0.07), paintMat);
  rwBackplate.position.set(0, 1.1, -2.14);
  rwBackplate.castShadow = !isGhost;
  chassisGroup.add(rwBackplate);

  // Crisp unclipped rear-wing decal right on the back face (-Z) facing chase camera!
  if (!isGhost && wingDecalTex) {
    const decalMat = new THREE.MeshBasicMaterial({ map: wingDecalTex });
    const decalPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.48, 0.33), decalMat);
    decalPlane.position.set(0, 1.1, -2.178);
    decalPlane.rotation.y = Math.PI;
    chassisGroup.add(decalPlane);
  }

  // Sculpted scarlet rear-wing endplates with cutaway base
  const endShape = new THREE.Shape();
  endShape.moveTo(-2.22, 0.52);
  endShape.lineTo(-1.82, 0.58);
  endShape.lineTo(-1.76, 1.28);
  endShape.lineTo(-2.24, 1.28);
  endShape.closePath();
  const endGeo = new THREE.ExtrudeGeometry(endShape, {
    depth: 0.05,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  endGeo.translate(0, 0, -0.025);
  endGeo.rotateY(-Math.PI / 2);

  for (const side of [-1, 1]) {
    const endplate = new THREE.Mesh(endGeo, paintMat);
    endplate.position.set(side * 0.78, 0, 0);
    endplate.castShadow = !isGhost;
    chassisGroup.add(endplate);
  }

  // 9. Exposed Carbon Double-Wishbone Suspension Arms + Pushrods
  for (const zAxle of [1.52, -1.46]) {
    const upperA = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.032, 0.07), carbonMat);
    upperA.position.set(0, 0.48, zAxle);
    chassisGroup.add(upperA);

    const lowerA = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.032, 0.085), carbonMat);
    lowerA.position.set(0, 0.28, zAxle);
    chassisGroup.add(lowerA);

    for (const side of [-1, 1]) {
      const pushrod = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.65, 6), darkMetalMat);
      pushrod.position.set(side * 0.58, 0.42, zAxle - 0.06);
      pushrod.rotation.z = side * 0.92;
      chassisGroup.add(pushrod);
    }
  }

  // 10. 4 Ultra-Wide Sculpted Pirelli-Style Slick Wheels
  const wheels: THREE.Object3D[] = [];
  const caliperMat = isGhost ? paintMat : new THREE.MeshStandardMaterial({ color: 0xea3829, roughness: 0.3, metalness: 0.4 });

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(-0.98, 0.37, 1.54);
  const flWheel = buildRealisticWheel(0.37, 0.38, tireMat, sidewallMat, darkMetalMat, caliperMat, isGhost);
  frontLeftPivot.add(flWheel);
  root.add(frontLeftPivot);
  wheels.push(flWheel);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(0.98, 0.37, 1.54);
  const frWheel = buildRealisticWheel(0.37, 0.38, tireMat, sidewallMat, darkMetalMat, caliperMat, isGhost);
  frontRightPivot.add(frWheel);
  root.add(frontRightPivot);
  wheels.push(frWheel);

  const rlWheel = buildRealisticWheel(0.41, 0.49, tireMat, sidewallMat, darkMetalMat, caliperMat, isGhost);
  rlWheel.position.set(-1.02, 0.41, -1.46);
  root.add(rlWheel);
  wheels.push(rlWheel);

  const rrWheel = buildRealisticWheel(0.41, 0.49, tireMat, sidewallMat, darkMetalMat, caliperMat, isGhost);
  rrWheel.position.set(1.02, 0.41, -1.46);
  root.add(rrWheel);
  wheels.push(rrWheel);

  // 11. Night-Mode Forward Headlight Cones
  const headlights: THREE.SpotLight[] = [];
  const headlightGlows: THREE.Mesh[] = [];
  if (!isGhost) {
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight(0xfff6e5, 0, 175, Math.PI * 0.34, 0.9, 1.0);
      spot.position.set(side * 0.34, 0.5, 1.85);
      const target = new THREE.Object3D();
      target.position.set(side * 1.8, -0.2, 32);
      chassisGroup.add(target);
      spot.target = target;
      chassisGroup.add(spot);
      headlights.push(spot);

      const glow = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.045, 0.05),
        new THREE.MeshBasicMaterial({ color: 0xfff8e7 })
      );
      glow.position.set(side * 0.34, 0.44, 2.08);
      glow.visible = false;
      chassisGroup.add(glow);
      headlightGlows.push(glow);
    }
  }

  return {
    root,
    chassisGroup,
    frontLeftPivot,
    frontRightPivot,
    wheels,
    brakeLightMat,
    exhaustGlowMat,
    headlights,
    headlightGlows,
  };
}
