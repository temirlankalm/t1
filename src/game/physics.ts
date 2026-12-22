import * as THREE from 'three';
import { CarState, TrackData } from '../types';
import { sampleTrackAt } from './trackGenerator';

export interface DrivingInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: boolean;
}

export function createInitialCarState(): CarState {
  return {
    s: 0,
    lat: 0,
    headingOffset: 0,
    speed: 0,
    latVel: 0,
    steerAngle: 0,
    throttle: 0,
    brake: 0,
    handbrake: false,
    drifting: false,
    driftIntensity: 0,
    gear: 1,
    rpm: 0.14,
    railHitCooldown: 0,
    railHitTimer: 0,
    railHits: 0,
    topSpeedKmh: 0,
    wheelSpin: 0,
    onKerb: false,
    drsActive: false,
    lapProgress: 0,
    lapTimeMs: 0,
    sectors: [0, 0, 0, 0],
    sectorIndex: 0,
  };
}

export interface PhysicsStepResult {
  finishedLap: boolean;
  railHitIntensity: number; // >0 if hit this step
  crossedSector: number; // 1..4 if crossed this step, else 0
}

/**
 * Semi-arcade Formula 1 physics in curvilinear circuit coordinates.
 * Guarantees zero wall-tunneling, thrilling 260+ km/h straights, expressive corner weight transfer,
 * handbrake drifting with slip angle, kerb rumble, and crisp guardrail feedback.
 */
export function stepCarPhysics(
  car: CarState,
  track: TrackData,
  input: DrivingInput,
  dt: number
): PhysicsStepResult {
  const safeDt = Math.min(0.05, Math.max(0.001, dt));
  const sample = sampleTrackAt(track, car.s);
  const halfTrack = track.roadWidth * 0.5 - 1.15;

  car.throttle = input.throttle;
  car.brake = input.brake;
  car.handbrake = input.handbrake;

  // Smooth steering response (faster turn-in at low/mid speed, composed stability at 240+ km/h)
  const steerLerp = 1 - Math.exp(-11.5 * safeDt);
  car.steerAngle += (input.steer - car.steerAngle) * steerLerp;

  const speedKmh = Math.abs(car.speed) * 3.6;

  // DRS boost on straights / suspension bridges above 180 km/h
  const isStraight = Math.abs(sample.curvature) < 0.0022;
  car.drsActive = isStraight && speedKmh > 175 && input.throttle > 0.7 && !input.handbrake;

  // Top speed: ~258 km/h standard, ~274 km/h with straight/bridge DRS
  const maxSpeedMs = car.drsActive ? 76.2 : 71.8; // 274 km/h vs 258 km/h
  const maxReverseMs = -18.0;

  // Acceleration curve: punchy low-gear launch, progressive aero drag at high speed
  let accel = 0;
  if (input.throttle > 0.01) {
    const speedRatio = Math.max(0, car.speed / maxSpeedMs);
    const enginePush = (34.5 * (1 - Math.pow(speedRatio, 1.55)) + 4.5) * input.throttle;
    accel += enginePush;
  }

  if (input.brake > 0.01) {
    if (car.speed > 1.2) {
      // High-downforce F1 carbon brakes
      accel -= 46.0 * input.brake;
    } else {
      // Reverse gear
      accel -= 14.0 * input.brake;
    }
  }

  // Rolling resistance + aerodynamic drag
  const aeroDrag = 0.0038 * car.speed * Math.abs(car.speed) + 0.16 * car.speed;
  accel -= aeroDrag;

  // Drift scrubbing & gentle cornering drag
  const absSlip = Math.abs(car.headingOffset);
  if (input.handbrake && car.speed > 12) {
    accel -= 11.5;
  } else if (absSlip > 0.14) {
    accel -= absSlip * 9.5;
  }

  // Slight gravity influence on hills (fun tactile elevation feel)
  const slope = sample.tangent.y; // sin(pitch)
  accel -= slope * 7.2;

  car.speed += accel * safeDt;
  car.speed = THREE.MathUtils.clamp(car.speed, maxReverseMs, maxSpeedMs);

  // Stop creeping at very low speed with no input
  if (Math.abs(car.speed) < 0.25 && input.throttle < 0.05 && input.brake < 0.05) {
    car.speed = 0;
  }

  // Steering angular rate (yaw)
  const speedNorm = Math.min(1, Math.abs(car.speed) / 14);
  const highSpeedStability = 1.0 - Math.min(0.46, (speedKmh / 270) * 0.46);
  const driftTurnBoost = input.handbrake && speedKmh > 45 ? 1.48 : 1.0;
  const dirSign = car.speed >= -0.1 ? 1 : -1;

  // Note: +steer is RIGHT, and +headingOffset is pointing toward +right side of track
  const yawRate = car.steerAngle * 2.15 * speedNorm * highSpeedStability * driftTurnBoost * dirSign;

  // Track curvature naturally rotates the track tangent beneath the car by `curvature * ds`
  const forwardVel = car.speed * Math.cos(car.headingOffset);
  const ds = forwardVel * safeDt;
  const trackTurnDelta = sample.curvature * ds;

  // Update heading relative to track tangent
  car.headingOffset += yawRate * safeDt - trackTurnDelta;

  // Natural self-centering alignment torque when not actively drifting (makes keyboard driving feel silky!)
  const gripFactor = input.handbrake ? 1.2 : 3.4;
  if (Math.abs(input.steer) < 0.05 && Math.abs(car.speed) > 4) {
    car.headingOffset *= Math.exp(-gripFactor * 0.45 * safeDt);
  }
  car.headingOffset = THREE.MathUtils.clamp(car.headingOffset, -1.15, 1.15);

  // Lateral motion: direct heading component + subtle centrifugal slide on sharp high-speed corners
  const centrifugal = (car.speed * car.speed * -sample.curvature) * (input.handbrake ? 0.22 : 0.085);
  const targetLatVel = car.speed * Math.sin(car.headingOffset) + centrifugal;
  const latGrip = input.handbrake ? 4.2 : 11.5;
  car.latVel += (targetLatVel - car.latVel) * (1 - Math.exp(-latGrip * safeDt));

  car.lat += car.latVel * safeDt;

  // Kerb detection
  const kerbStart = halfTrack - 1.35;
  car.onKerb = Math.abs(car.lat) > kerbStart && Math.abs(sample.curvature) > 0.0022;

  // Drift state calculation
  const lateralLoad = Math.abs(car.steerAngle) * (speedKmh / 160) + (input.handbrake ? 0.65 : 0);
  car.drifting = speedKmh > 42 && (input.handbrake || (Math.abs(car.headingOffset) > 0.17 && lateralLoad > 0.65));
  const targetDrift = car.drifting
    ? Math.min(1, (input.handbrake ? 0.65 : 0.25) + Math.abs(car.headingOffset) * 1.4)
    : 0;
  car.driftIntensity += (targetDrift - car.driftIntensity) * (1 - Math.exp(-10 * safeDt));

  // Guardrail Collision Detection
  let railHitIntensity = 0;
  if (car.railHitCooldown > 0) car.railHitCooldown = Math.max(0, car.railHitCooldown - safeDt);
  if (car.railHitTimer > 0) car.railHitTimer = Math.max(0, car.railHitTimer - safeDt);

  if (Math.abs(car.lat) > halfTrack) {
    const sign = Math.sign(car.lat);
    car.lat = sign * halfTrack;

    const impactSpeed = Math.abs(car.latVel) + Math.abs(car.speed) * Math.abs(Math.sin(car.headingOffset));
    // Bounce back gently & straighten heading parallel to rail
    car.latVel = -sign * Math.min(4.5, Math.abs(car.latVel) * 0.35 + 1.4);
    car.headingOffset *= 0.38;
    // Speed scrub on rail contact (punishing enough to matter, smooth enough to stay fun)
    car.speed *= 0.84;

    if (car.railHitCooldown <= 0 && speedKmh > 25) {
      railHitIntensity = THREE.MathUtils.clamp(impactSpeed / 18, 0.3, 1.0);
      car.railHits += 1;
      car.railHitCooldown = 0.55;
      car.railHitTimer = 1.15;
    }
  }

  // Advance arc length along circuit
  const prevS = car.s;
  car.s += ds;

  // Prevent reversing behind start line at start of race
  if (car.s < 0 && prevS < 60) {
    car.s = 0;
    if (car.speed < 0) car.speed = 0;
  }

  // Lap timer & sector splits (Q1, Q2, Q3, Q4 of the year!)
  car.lapTimeMs += safeDt * 1000;
  car.lapProgress = THREE.MathUtils.clamp(car.s / track.totalLength, 0, 1);

  let crossedSector = 0;
  const nextQuarter = (car.sectorIndex + 1) * 0.25;
  if (car.sectorIndex < 3 && car.lapProgress >= nextQuarter) {
    const prevSum = car.sectors[0] + car.sectors[1] + car.sectors[2];
    car.sectors[car.sectorIndex] = Math.round(car.lapTimeMs - prevSum);
    car.sectorIndex++;
    crossedSector = car.sectorIndex;
  }

  let finishedLap = false;
  if (car.s >= track.totalLength) {
    const prevSum = car.sectors[0] + car.sectors[1] + car.sectors[2];
    car.sectors[3] = Math.max(0, Math.round(car.lapTimeMs - prevSum));
    car.lapProgress = 1;
    finishedLap = true;
    crossedSector = 4;
  }

  // Track top speed & wheel spin
  const newSpeedKmh = Math.max(0, car.speed * 3.6);
  if (newSpeedKmh > car.topSpeedKmh) car.topSpeedKmh = newSpeedKmh;
  car.wheelSpin += (car.speed / 0.37) * safeDt;

  // Realistic 6-speed F1 gearbox & RPM readout
  if (car.speed < -0.4) {
    car.gear = 0; // Reverse
    car.rpm = THREE.MathUtils.clamp(0.2 + (Math.abs(car.speed) / 18) * 0.65, 0.15, 0.9);
  } else {
    const thresholds = [0, 62, 108, 152, 194, 232, 285];
    let gear = 1;
    for (let g = 1; g <= 6; g++) {
      if (newSpeedKmh >= thresholds[g - 1]) gear = g;
    }
    car.gear = gear;
    const gMin = thresholds[gear - 1];
    const gMax = thresholds[gear];
    const inGear = THREE.MathUtils.clamp((newSpeedKmh - gMin) / Math.max(1, gMax - gMin), 0, 1);
    const targetRpm = gear === 1 ? 0.16 + inGear * 0.82 : 0.44 + inGear * 0.54;
    car.rpm += (targetRpm - car.rpm) * (1 - Math.exp(-16 * safeDt));
  }

  return { finishedLap, railHitIntensity, crossedSector };
}

/**
 * Computes world position and orientation quaternion for a car at (s, lat, headingOffset).
 */
export function computeCarWorldTransform(
  track: TrackData,
  s: number,
  lat: number,
  headingOffset: number,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion
): void {
  const sp = sampleTrackAt(track, s);
  outPos.copy(sp.pos).addScaledVector(sp.right, lat).addScaledVector(sp.up, 0.04);

  // Forward direction rotated by headingOffset around track surface `up`
  const cosH = Math.cos(headingOffset);
  const sinH = Math.sin(headingOffset);
  const forward = new THREE.Vector3()
    .addScaledVector(sp.tangent, cosH)
    .addScaledVector(sp.right, sinH)
    .normalize();
  const right = new THREE.Vector3().crossVectors(forward, sp.up).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();

  // Basis matrix where local +Z = forward, +X = -right (so +X is car's right side when looking down +Z? Wait: in Three.js,
  // right-handed basis: X x Y = Z. If Y = up and Z = forward, then X = Y x Z = up x forward = -right!
  // Let's keep X = up x forward so det = +1 and our symmetric car sits upright facing +Z!)
  const basisX = new THREE.Vector3().crossVectors(up, forward).normalize();
  const mat = new THREE.Matrix4().makeBasis(basisX, up, forward);
  outQuat.setFromRotationMatrix(mat);
}
