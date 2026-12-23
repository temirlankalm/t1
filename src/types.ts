import * as THREE from 'three';

export interface ContributionDay {
  date: string; // YYYY-MM-DD
  count: number;
  level: number; // 0..4
}

export interface ContributionProfile {
  username: string;
  totalContributions: number;
  activeDays: number;
  maxDayCount: number;
  maxDayDate: string;
  longestStreak: number;
  longestGap: number;
  days: ContributionDay[];
  source: 'github' | 'custom' | 'demo';
}

export interface TrackSample {
  index: number;
  s: number; // arc length in meters from start
  t: number; // normalized [0, 1)
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number; // signed rad/m (+ right, - left)
  banking: number; // radians
  dayIndex: number; // 0..364
  isBridge: boolean;
  bridgeIndex: number; // -1 if not bridge
  elevation: number;
}

export interface BridgeSpan {
  index: number;
  startS: number;
  endS: number;
  lengthM: number;
  daysOff: number;
  startDate: string;
  endDate: string;
  startSample: number;
  endSample: number;
}

export interface TurnCallout {
  number: number;
  s: number; // apex s
  entryS: number;
  direction: 'left' | 'right';
  severity: 1 | 2 | 3; // 1 = fast, 2 = medium, 3 = hairpin
  maxCurvature: number;
}

export interface TowerData {
  dayIndex: number;
  date: string;
  count: number;
  level: number;
  side: -1 | 1;
  pos: THREE.Vector3;
  yaw: number;
  width: number;
  depth: number;
  height: number;
  isPeak: boolean;
}

export interface GantryData {
  s: number;
  sampleIndex: number;
  kind: 'start' | 'month' | 'bridge' | 'peak';
  title: string;
  subtitle: string;
}

export interface TrackData {
  profile: ContributionProfile;
  samples: TrackSample[];
  totalLength: number; // meters
  roadWidth: number; // meters (full asphalt width)
  bridges: BridgeSpan[];
  turns: TurnCallout[];
  towers: TowerData[];
  gantries: GantryData[];
  bounds: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    center: THREE.Vector3;
    radius: number;
  };
  parTimeMs: number;
}

export type CameraMode = 'chase' | 'cockpit' | 'bumper';
export type GamePhase = 'landing' | 'prerace' | 'countdown' | 'racing' | 'paused' | 'finished' | 'replay';

export interface GameSettings {
  sfxVolume: number; // 0..1
  engineMode: 'real' | 'voice' | 'synth';
  musicEnabled: boolean;
  nightMode: boolean;
  reducedMotion: boolean;
  autoThrottle: boolean;
  graphicsQuality: 'auto' | 'high' | 'low';
  mirrorEnabled: boolean;
}

export interface ReplayFrame {
  t: number; // ms since green light
  s: number; // meters along track
  lat: number; // lateral offset meters
  yawOff: number; // heading offset relative to track tangent (rad)
  speed: number; // m/s
  steer: number; // -1..1
  brake: number; // 0..1
}

export interface ReplayPayload {
  v: 1;
  u: string; // username
  ms: number; // official lap time ms
  q: [number, number, number, number]; // Q1..Q4 split times ms
  topKmh: number;
  hits: number;
  frames: ReplayFrame[];
}

export interface LapRecord {
  username: string;
  timeMs: number;
  dateIso: string;
  topKmh: number;
  hits: number;
  sectors: [number, number, number, number];
  replay?: ReplayPayload;
}

export interface LeaderboardEntry {
  id: string;
  circuit: string;
  driverName: string;
  timeMs: number;
  topKmh: number;
  hits: number;
  sectors: [number, number, number, number];
  trackLengthM: number;
  dateIso: string;
  ghostHash?: string | null;
}

export interface PopularCircuit {
  circuit: string;
  runs: number;
}

export interface LeaderboardResponse {
  circuit: string;
  todayRecord: LeaderboardEntry | null;
  bestRecord: LeaderboardEntry | null;
  circuitRecords: LeaderboardEntry[];
  globalTop: LeaderboardEntry[];
  recentRuns: LeaderboardEntry[];
  popularCircuits: PopularCircuit[];
  storage: string;
}

export interface SubmitRecordResult {
  saved: boolean;
  improved: boolean;
  rank: number;
  entry: LeaderboardEntry;
  leaderboard: LeaderboardResponse;
}

export interface CarState {
  s: number; // track progress in meters (0..totalLength)
  lat: number; // lateral offset from centerline (m)
  headingOffset: number; // angle relative to track tangent (rad)
  speed: number; // forward speed m/s
  latVel: number; // lateral slip velocity m/s
  steerAngle: number; // visual/physics steering [-1..1]
  throttle: number; // 0..1
  brake: number; // 0..1
  handbrake: boolean;
  drifting: boolean;
  driftIntensity: number; // 0..1
  gear: number; // 1..8 (0 = R)
  rpm: number; // 0..1 normalized
  longG: number; // longitudinal acceleration G (+accel / -brake)
  latG: number; // lateral cornering G
  brakeTemp: number; // 0..1 glowing carbon brake disc heat
  shiftFlash: number; // 0..1 exhaust backfire pulse on shifts
  drsOpen: number; // 0..1 smooth animated DRS wing flap angle
  kerbPhase: number; // high-freq suspension bounce phase on kerbs
  railHitCooldown: number;
  railHitTimer: number; // >0 shows "rail contact" HUD badge
  railHitSide: number; // -1 left or +1 right for spark emission
  railHits: number;
  topSpeedKmh: number;
  wheelSpin: number;
  onKerb: boolean;
  drsActive: boolean;
  lapProgress: number; // 0..1
  lapTimeMs: number;
  sectors: [number, number, number, number];
  sectorIndex: number;
}
