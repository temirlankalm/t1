import * as THREE from 'three';

export interface FormulaCarRig {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  frontLeftPivot: THREE.Group;
  frontRightPivot: THREE.Group;
  wheels: THREE.Mesh[];
  brakeLightMat: THREE.MeshStandardMaterial;
  headlights: THREE.SpotLight[];
  headlightGlows: THREE.Mesh[];
}

function createRearWingTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#2e3338';
  ctx.fillRect(0, 0, 512, 160);

  // Subtle crimson stripe along top edge
  ctx.fillStyle = '#873033';
  ctx.fillRect(0, 0, 512, 14);

  // Bold T1 branding
  ctx.fillStyle = '#efeeee';
  ctx.font = '600 84px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T1 · TEMIR', 256, 92);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Builds an architectural open-wheel Formula T1 car in pure temr.dev livery:
 * Matte eggshell clay (#f6f5f4), deep slate carbon (#2e3338), wine-crimson (#873033) accents.
 */
export function buildFormulaCar(isGhost = false): FormulaCarRig {
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const bodyMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x873033,
        roughness: 0.25,
        metalness: 0.1,
        transparent: true,
        opacity: 0.34,
        emissive: 0x873033,
        emissiveIntensity: 0.35,
      })
    : new THREE.MeshStandardMaterial({
        color: 0xf6f5f4,
        roughness: 0.32,
        metalness: 0.14,
      });

  const carbonMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x873033,
        roughness: 0.4,
        transparent: true,
        opacity: 0.28,
      })
    : new THREE.MeshStandardMaterial({
        color: 0x262a2f,
        roughness: 0.55,
        metalness: 0.28,
      });

  const crimsonMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0xc94a4e,
        roughness: 0.3,
        transparent: true,
        opacity: 0.48,
        emissive: 0x873033,
        emissiveIntensity: 0.5,
      })
    : new THREE.MeshStandardMaterial({
        color: 0x873033,
        roughness: 0.35,
        metalness: 0.18,
      });

  const tireMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x5c2225,
        transparent: true,
        opacity: 0.35,
      })
    : new THREE.MeshStandardMaterial({
        color: 0x1a1d21,
        roughness: 0.85,
        metalness: 0.08,
      });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x6c727a,
    roughness: 0.3,
    metalness: 0.72,
    transparent: isGhost,
    opacity: isGhost ? 0.35 : 1,
  });

  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0x873033,
    emissive: 0xd9383e,
    emissiveIntensity: isGhost ? 0.8 : 0.45,
    roughness: 0.2,
  });

  // Floor / diffuser plank (car faces +Z in local coordinates)
  const floor = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.1, 4.1), carbonMat);
  floor.position.set(0, 0.18, -0.1);
  floor.castShadow = !isGhost;
  floor.receiveShadow = !isGhost;
  chassisGroup.add(floor);

  // Main monocoque tub
  const tub = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.46, 2.55), bodyMat);
  tub.position.set(0, 0.46, 0.05);
  tub.castShadow = !isGhost;
  chassisGroup.add(tub);

  // Tapered nose cone
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.24, 1.55), bodyMat);
  nose.position.set(0, 0.36, 1.72);
  nose.rotation.x = 0.07;
  nose.castShadow = !isGhost;
  chassisGroup.add(nose);

  // Wine-crimson nose livery stripe
  const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 1.85), crimsonMat);
  noseStripe.position.set(0, 0.49, 1.48);
  noseStripe.rotation.x = 0.06;
  chassisGroup.add(noseStripe);

  // Sculpted sidepods (L & R)
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 1.78), bodyMat);
    pod.position.set(side * 0.56, 0.41, -0.25);
    pod.castShadow = !isGhost;
    chassisGroup.add(pod);

    // Sidepod crimson accent blade
    const podTrim = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.07, 1.65), crimsonMat);
    podTrim.position.set(side * 0.56, 0.59, -0.25);
    chassisGroup.add(podTrim);

    // Sidepod dark air intake mouth
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.12), carbonMat);
    intake.position.set(side * 0.56, 0.44, 0.64);
    chassisGroup.add(intake);
  }

  // Engine cover & shark fin
  const engineCover = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.42, 1.45), bodyMat);
  engineCover.position.set(0, 0.72, -0.78);
  engineCover.castShadow = !isGhost;
  chassisGroup.add(engineCover);

  const airbox = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.28, 0.52), carbonMat);
  airbox.position.set(0, 0.94, -0.22);
  chassisGroup.add(airbox);

  const sharkFin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 1.2), crimsonMat);
  sharkFin.position.set(0, 0.96, -1.05);
  chassisGroup.add(sharkFin);

  // Cockpit opening + driver helmet + Halo safety bar
  const cockpitRecess = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.84), carbonMat);
  cockpitRecess.position.set(0, 0.66, 0.22);
  chassisGroup.add(cockpitRecess);

  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 12), bodyMat);
  helmet.position.set(0, 0.81, 0.16);
  chassisGroup.add(helmet);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.16), carbonMat);
  visor.position.set(0, 0.82, 0.29);
  chassisGroup.add(visor);

  // Signature crimson Halo arch
  const haloBar = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.036, 8, 18, Math.PI), crimsonMat);
  haloBar.rotation.x = Math.PI * 0.52;
  haloBar.position.set(0, 0.83, 0.26);
  chassisGroup.add(haloBar);

  const haloPillar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.28, 0.06), crimsonMat);
  haloPillar.position.set(0, 0.74, 0.56);
  haloPillar.rotation.x = -0.35;
  chassisGroup.add(haloPillar);

  // Front Wing Assembly
  const frontWingMain = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.06, 0.44), carbonMat);
  frontWingMain.position.set(0, 0.16, 2.34);
  frontWingMain.castShadow = !isGhost;
  chassisGroup.add(frontWingMain);

  const frontWingFlap = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.045, 0.2), bodyMat);
  frontWingFlap.position.set(0, 0.22, 2.2);
  frontWingFlap.rotation.x = 0.22;
  chassisGroup.add(frontWingFlap);

  for (const side of [-1, 1]) {
    const fEnd = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 0.52), crimsonMat);
    fEnd.position.set(side * 1.01, 0.25, 2.32);
    chassisGroup.add(fEnd);
  }

  // Rear Wing Assembly with crisp T1 · TEMIR branding plate facing chase camera
  const rearWingTex = isGhost ? null : createRearWingTexture();
  const rearWingMain = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.08, 0.36), carbonMat);
  rearWingMain.position.set(0, 0.94, -2.04);
  rearWingMain.rotation.x = 0.08;
  rearWingMain.castShadow = !isGhost;
  chassisGroup.add(rearWingMain);

  const rearWingUpper = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.26, 0.06), isGhost ? crimsonMat : carbonMat);
  rearWingUpper.position.set(0, 1.1, -2.14);
  rearWingUpper.rotation.x = -0.18;
  rearWingUpper.castShadow = !isGhost;
  chassisGroup.add(rearWingUpper);

  if (!isGhost && rearWingTex) {
    const wingPlateMat = new THREE.MeshStandardMaterial({
      map: rearWingTex,
      roughness: 0.36,
      metalness: 0.16,
    });
    const wingPlate = new THREE.Mesh(new THREE.PlaneGeometry(1.26, 0.25), wingPlateMat);
    wingPlate.position.set(0, 1.1, -2.175);
    wingPlate.rotation.y = Math.PI;
    wingPlate.rotation.x = 0.18;
    chassisGroup.add(wingPlate);
  }

  for (const side of [-1, 1]) {
    const rEnd = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.58, 0.56), crimsonMat);
    rEnd.position.set(side * 0.67, 0.92, -2.06);
    chassisGroup.add(rEnd);

    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.52, 0.16), carbonMat);
    strut.position.set(side * 0.22, 0.74, -1.96);
    chassisGroup.add(strut);
  }

  // Rear rain / brake light LED
  const brakeLed = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.08), brakeLightMat);
  brakeLed.position.set(0, 0.42, -2.14);
  chassisGroup.add(brakeLed);

  // Exposed Suspension Wishbones
  const suspMat = carbonMat;
  for (const zPos of [1.46, -1.42]) {
    const upperArm = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.04, 0.08), suspMat);
    upperArm.position.set(0, 0.46, zPos);
    chassisGroup.add(upperArm);

    const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.04, 0.09), suspMat);
    lowerArm.position.set(0, 0.28, zPos);
    chassisGroup.add(lowerArm);
  }

  // 4 Wide Slick F1 Wheels
  const wheels: THREE.Mesh[] = [];
  const createWheel = (radius: number, width: number): THREE.Mesh => {
    const cylGeo = new THREE.CylinderGeometry(radius, radius, width, 20);
    cylGeo.rotateZ(Math.PI / 2);
    const wheelMesh = new THREE.Mesh(cylGeo, tireMat);
    wheelMesh.castShadow = !isGhost;

    // Alloy rim hub
    const rimGeo = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.02, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    wheelMesh.add(rimMesh);

    // Signature crimson Pirelli-style sidewall ring
    if (!isGhost) {
      const ringGeo = new THREE.TorusGeometry(radius * 0.72, 0.018, 6, 20);
      ringGeo.rotateY(Math.PI / 2);
      const ringL = new THREE.Mesh(ringGeo, crimsonMat);
      ringL.position.x = width * 0.505;
      wheelMesh.add(ringL);
      const ringR = ringL.clone();
      ringR.position.x = -width * 0.505;
      wheelMesh.add(ringR);
    }

    return wheelMesh;
  };

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(-0.94, 0.35, 1.48);
  const flWheel = createWheel(0.35, 0.36);
  frontLeftPivot.add(flWheel);
  root.add(frontLeftPivot);
  wheels.push(flWheel);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(0.94, 0.35, 1.48);
  const frWheel = createWheel(0.35, 0.36);
  frontRightPivot.add(frWheel);
  root.add(frontRightPivot);
  wheels.push(frWheel);

  const rlWheel = createWheel(0.39, 0.45);
  rlWheel.position.set(-0.98, 0.39, -1.42);
  root.add(rlWheel);
  wheels.push(rlWheel);

  const rrWheel = createWheel(0.39, 0.45);
  rrWheel.position.set(0.98, 0.39, -1.42);
  root.add(rrWheel);
  wheels.push(rrWheel);

  // Night-mode forward headlights (turned on only in night race mode)
  const headlights: THREE.SpotLight[] = [];
  const headlightGlows: THREE.Mesh[] = [];
  if (!isGhost) {
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight(0xfff4e2, 0, 150, Math.PI * 0.3, 0.88, 1.05);
      spot.position.set(side * 0.36, 0.52, 1.75);
      const target = new THREE.Object3D();
      target.position.set(side * 1.4, 0.0, 26);
      chassisGroup.add(target);
      spot.target = target;
      chassisGroup.add(spot);
      headlights.push(spot);

      const glow = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.05, 0.06),
        new THREE.MeshBasicMaterial({ color: 0xfff3de })
      );
      glow.position.set(side * 0.36, 0.46, 2.02);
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
    headlights,
    headlightGlows,
  };
}
