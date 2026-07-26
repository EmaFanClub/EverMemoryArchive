import { createHash, createHmac, randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import {
  S3_CONTRACT_REVISION,
  S3DomainError,
  type ActivityOutcomeObservation,
  type ActivityReceipt,
  type CommittedActivityEvent,
  type EffectCounters,
  type EpisodeSurface,
  type GoalCore,
  type LegacyLifeActivity,
  type LifeActivityW7A,
  type ProposalLite,
  type SharedEpisode,
  type SoloScope,
} from "./contracts";

const canonical = (v: unknown): string =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? `[${v.map(canonical).join(",")}]`
      : `{${Object.entries(v as Record<string, unknown>)
          .filter(([, x]) => x !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
          .join(",")}}`;
const hash = (v: unknown) =>
  createHash("sha256").update(canonical(v)).digest("hex");
const clone = <T>(v: T): T => structuredClone(v);
const key = (
  s: { realmId: string; worldId: string; actorId: number },
  id: string,
) => `${s.realmId}\0${s.worldId}\0${s.actorId}\0${id}`;
export function readSoloCompatibleActivity(
  record: LegacyLifeActivity,
): LifeActivityW7A {
  const id = String(record.activityId);
  const status = [
    "scheduled",
    "completed",
    "partial",
    "rescheduled",
    "not_achieved",
  ].includes(String(record.status))
    ? (record.status as LifeActivityW7A["status"])
    : "scheduled";
  return {
    schemaVersion: "s3.life-activity.w7a.v1",
    activityId: id,
    aggregateId:
      typeof record.aggregateId === "string" ? record.aggregateId : id,
    actorId: record.actorId,
    participants: Array.isArray(record.participants)
      ? record.participants.filter((x): x is number => Number.isInteger(x))
      : [record.actorId],
    realmId: typeof record.realmId === "string" ? record.realmId : "legacy",
    worldId: typeof record.worldId === "string" ? record.worldId : "legacy",
    authorityEpoch: Number.isInteger(record.authorityEpoch)
      ? Number(record.authorityEpoch)
      : 0,
    kind: typeof record.kind === "string" ? record.kind : "legacy",
    status,
    revision: Number.isInteger(record.revision) ? Number(record.revision) : 0,
  };
}
interface CreateGoalInput extends SoloScope {
  goalId: string;
  title: string;
  targetUnits: number;
}
interface CreateProposalInput extends SoloScope {
  proposalId: string;
  summary: string;
  createdAt: number;
  expiresAt: number;
}
export interface ActivityCommand extends SoloScope {
  commandNaturalKey: string;
  activityId: string;
  aggregateId?: string;
  participants: readonly number[];
  kind: string;
  expectedRevision: number;
  scheduledFor?: number;
  goalId?: string;
  proposalAcceptance?: {
    proposalId: string;
    responseNaturalKey: string;
    acceptedAt: number;
  };
}
export interface OutcomeInput {
  receiptId: string;
  observation: ActivityOutcomeObservation;
}
export interface EpisodeInput {
  scope: SoloScope;
  sourceCommittedEventId: string;
  episodeKind: string;
  surface: EpisodeSurface;
}

export interface IsolatedS3StoreOptions {
  /** Synthetic authority resolver. Undefined means an unregistered scope fails closed. */
  resolveInitialAuthorityEpoch?: (
    scope: Omit<SoloScope, "authorityEpoch">,
  ) => number | undefined;
}

/** Injectable shared authority state. It is an isolated adapter, not a production database. */
export class IsolatedS3LifeGoalStore {
  readonly goals = new Map<string, GoalCore>();
  readonly proposals = new Map<string, ProposalLite>();
  readonly activities = new Map<string, LifeActivityW7A>();
  readonly receiptsByNaturalKey = new Map<string, ActivityReceipt>();
  readonly receiptsById = new Map<string, ActivityReceipt>();
  readonly eventsByObservation = new Map<string, CommittedActivityEvent>();
  readonly observationHashes = new Map<string, string>();
  readonly settlements = new Map<
    string,
    {
      event: CommittedActivityEvent;
      activity: LifeActivityW7A;
      goal?: GoalCore;
    }
  >();
  readonly episodes = new Map<string, SharedEpisode>();
  readonly authorityEpochs = new Map<string, number>();
  proofKey = randomBytes(32);

  constructor(private readonly options: IsolatedS3StoreOptions = {}) {}

  runExclusive<T>(operation: () => T): T {
    return operation();
  }

  currentAuthorityEpoch(
    scope: Omit<SoloScope, "authorityEpoch">,
  ): number | undefined {
    const scopeKey = key(scope, "authority-epoch");
    const stored = this.authorityEpochs.get(scopeKey);
    if (stored !== undefined) return stored;
    const resolved = this.options.resolveInitialAuthorityEpoch?.(scope);
    if (resolved !== undefined) this.authorityEpochs.set(scopeKey, resolved);
    return resolved;
  }

  registerAuthorityScope(scope: SoloScope): void {
    const current = this.currentAuthorityEpoch(scope);
    if (current !== undefined && current !== scope.authorityEpoch)
      throw new S3DomainError("AUTHORITY_EPOCH_STALE");
    this.authorityEpochs.set(
      key(scope, "authority-epoch"),
      scope.authorityEpoch,
    );
  }

  compareAndSetAuthorityEpoch(
    scope: Omit<SoloScope, "authorityEpoch">,
    expectedEpoch: number,
    nextEpoch: number,
  ): void {
    if (this.currentAuthorityEpoch(scope) !== expectedEpoch)
      throw new S3DomainError("AUTHORITY_EPOCH_STALE");
    this.authorityEpochs.set(key(scope, "authority-epoch"), nextEpoch);
  }
}

interface SerializedS3Payload {
  proofKey: string;
  maps: Record<string, [string, unknown][]>;
}
interface SerializedS3State {
  schemaVersion: "s3.isolated-file-store.v2";
  generation: number;
  previousChecksum: string | null;
  checksum: string;
  payload: SerializedS3Payload;
}
interface LockOwner {
  pid: number;
  processStartTime: string;
  bootId: string;
  token: string;
  acquiredAt: number;
}
export interface PersistentStateInspection {
  root: {
    realpath: string;
    dev: number;
    ino: number;
    uid: number;
    mode: number;
  };
  generation: number;
  stateHash: string;
  cardinality: {
    activities: number;
    receipts: number;
    events: number;
    epochs: number;
    episodes: number;
  };
}

const NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;
const currentUid = () => process.getuid?.() ?? -1;
const readProc = (path: string) => readFileSync(path, "utf8").trim();
const processStartTime = (pid: number): string | undefined => {
  try {
    const text = readProc(`/proc/${pid}/stat`),
      close = text.lastIndexOf(")");
    return text.slice(close + 2).split(/\s+/)[19];
  } catch {
    return undefined;
  }
};
const bootId = () => {
  try {
    return readProc("/proc/sys/kernel/random/boot_id");
  } catch {
    return "unknown-boot";
  }
};
const modeBits = (mode: number) => mode & 0o777;

/** Isolated durable adapter. All pathname entries are validated no-follow before use. */
export class IsolatedS3FileStore extends IsolatedS3LifeGoalStore {
  readonly root: string;
  readonly statePath: string;
  readonly previousStatePath: string;
  readonly lockPath: string;
  readonly #rootFd: number;
  readonly #rootIdentity: {
    dev: number;
    ino: number;
    uid: number;
    mode: number;
  };
  #inTransaction = false;
  #generation = 0;
  #stateHash = "";
  constructor(root: string, options: IsolatedS3StoreOptions = {}) {
    super(options);
    if (!isAbsolute(root)) throw new Error("S3_ISOLATED_ROOT_MUST_BE_ABSOLUTE");
    const protectedRoot = resolve(process.cwd(), ".ema_dev/runtime"),
      normalized = resolve(root);
    if (
      normalized === protectedRoot ||
      normalized.startsWith(`${protectedRoot}${sep}`) ||
      normalized.includes(`${sep}.ema_dev${sep}runtime`)
    )
      throw new Error("S3_PROTECTED_RUNTIME_ROOT_FORBIDDEN");
    this.#assertAncestorsNoSymlink(normalized);
    if (!existsSync(normalized)) {
      const parent = realpathSync(resolve(normalized, ".."));
      if (!normalized.startsWith(`${parent}${sep}`))
        throw new Error("S3_ROOT_ESCAPE");
      mkdirSync(normalized, { mode: 0o700 });
      this.#syncDirectory(parent);
    }
    const rootStat = lstatSync(normalized);
    if (
      !rootStat.isDirectory() ||
      rootStat.isSymbolicLink() ||
      rootStat.uid !== currentUid() ||
      modeBits(rootStat.mode) !== 0o700
    )
      throw new Error("S3_ROOT_AUTHORIZATION_DENIED");
    this.root = realpathSync(normalized);
    this.#rootFd = openSync(
      this.root,
      fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | NOFOLLOW,
    );
    const pinned = fstatSync(this.#rootFd);
    this.#rootIdentity = {
      dev: pinned.dev,
      ino: pinned.ino,
      uid: pinned.uid,
      mode: modeBits(pinned.mode),
    };
    const ioRoot = `/proc/self/fd/${this.#rootFd}`;
    this.statePath = join(ioRoot, "authority-state.json");
    this.previousStatePath = join(ioRoot, "authority-state.previous.json");
    this.lockPath = join(ioRoot, "authority.lock");
    const marker = join(ioRoot, ".ema-s3-isolated-store"),
      entries = this.#directoryEntries();
    if (!existsSync(marker)) {
      if (entries.length !== 0) throw new Error("S3_UNOWNED_NONEMPTY_ROOT");
      this.#durableCreate(marker, "isolated-only-v2\n", 0o600);
    }
    this.#assertRegularOwned(marker, 0o600);
    if (this.#readNoFollow(marker) !== "isolated-only-v2\n")
      throw new Error("S3_ISOLATION_MARKER_INVALID");
    for (const path of [
      this.statePath,
      this.previousStatePath,
      this.lockPath,
    ]) {
      try {
        if (lstatSync(path).isSymbolicLink())
          throw new Error("S3_SYMLINK_FORBIDDEN");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    this.#readExclusive(() => undefined);
  }
  override runExclusive<T>(operation: () => T): T {
    if (this.#inTransaction) return operation();
    this.#assertRootIdentity();
    const owner = this.#acquireLock();
    this.#inTransaction = true;
    try {
      this.#load();
      const result = operation();
      this.#assertRootIdentity();
      this.#save();
      this.#assertRootIdentity();
      return result;
    } finally {
      this.#inTransaction = false;
      this.#releaseLock(owner);
    }
  }
  inspectPersistentState(): PersistentStateInspection {
    return this.#readExclusive(() => {
      const st = fstatSync(this.#rootFd);
      return {
        root: {
          realpath: this.root,
          dev: st.dev,
          ino: st.ino,
          uid: st.uid,
          mode: modeBits(st.mode),
        },
        generation: this.#generation,
        stateHash: this.#stateHash,
        cardinality: {
          activities: this.activities.size,
          receipts: this.receiptsByNaturalKey.size,
          events: this.eventsByObservation.size,
          epochs: this.authorityEpochs.size,
          episodes: this.episodes.size,
        },
      };
    });
  }
  #readExclusive<T>(operation: () => T): T {
    this.#assertRootIdentity();
    const owner = this.#acquireLock();
    this.#inTransaction = true;
    try {
      this.#load();
      return operation();
    } finally {
      this.#inTransaction = false;
      this.#releaseLock(owner);
    }
  }
  #acquireLock(): LockOwner {
    const deadline = Date.now() + 10_000;
    while (true) {
      const owner: LockOwner = {
        pid: process.pid,
        processStartTime: processStartTime(process.pid) ?? "unknown",
        bootId: bootId(),
        token: randomBytes(24).toString("hex"),
        acquiredAt: Date.now(),
      };
      try {
        const fd = openSync(
          this.lockPath,
          fsConstants.O_WRONLY |
            fsConstants.O_CREAT |
            fsConstants.O_EXCL |
            NOFOLLOW,
          0o600,
        );
        try {
          writeSync(fd, JSON.stringify(owner));
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
        this.#syncDirectory(this.root);
        return owner;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        this.#recoverLockIfStale();
        if (Date.now() >= deadline)
          throw new Error("S3_ISOLATED_STORE_LOCK_TIMEOUT");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
  }
  #recoverLockIfStale(): void {
    let before;
    try {
      before = lstatSync(this.lockPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.uid !== currentUid() ||
      modeBits(before.mode) !== 0o600
    )
      throw new Error("S3_LOCK_AUTHORIZATION_DENIED");
    let owner: LockOwner | undefined;
    try {
      const text = this.#readNoFollow(this.lockPath);
      if (text) owner = JSON.parse(text) as LockOwner;
    } catch {
      if (Date.now() - before.mtimeMs < 500) return;
      throw new Error("S3_LOCK_CORRUPT");
    }
    if (!owner) {
      if (Date.now() - before.mtimeMs < 500) return;
    } else {
      const live =
        owner.bootId === bootId() &&
        processStartTime(owner.pid) === owner.processStartTime;
      if (live) return;
    }
    const after = lstatSync(this.lockPath);
    if (after.dev !== before.dev || after.ino !== before.ino) return;
    unlinkSync(this.lockPath);
    this.#syncDirectory(this.root);
  }
  #releaseLock(owner: LockOwner): void {
    const st = lstatSync(this.lockPath),
      current = JSON.parse(this.#readNoFollow(this.lockPath)) as LockOwner;
    if (current.token !== owner.token || st.isSymbolicLink())
      throw new Error("S3_LOCK_FENCE_LOST");
    unlinkSync(this.lockPath);
    this.#syncDirectory(this.root);
  }
  #mapEntries(): Record<string, Map<string, unknown>> {
    return {
      goals: this.goals as Map<string, unknown>,
      proposals: this.proposals as Map<string, unknown>,
      activities: this.activities as Map<string, unknown>,
      receiptsByNaturalKey: this.receiptsByNaturalKey as Map<string, unknown>,
      receiptsById: this.receiptsById as Map<string, unknown>,
      eventsByObservation: this.eventsByObservation as Map<string, unknown>,
      observationHashes: this.observationHashes as Map<string, unknown>,
      settlements: this.settlements as Map<string, unknown>,
      episodes: this.episodes as Map<string, unknown>,
      authorityEpochs: this.authorityEpochs as Map<string, unknown>,
    };
  }
  #decode(path: string): SerializedS3State | undefined {
    if (!existsSync(path)) return undefined;
    this.#assertRegularOwned(path, 0o600);
    try {
      const state = JSON.parse(this.#readNoFollow(path)) as SerializedS3State;
      if (
        state.schemaVersion !== "s3.isolated-file-store.v2" ||
        hash(state.payload) !== state.checksum ||
        !Number.isInteger(state.generation)
      )
        return undefined;
      return state;
    } catch {
      return undefined;
    }
  }
  #load(): void {
    const current = this.#decode(this.statePath),
      previous = this.#decode(this.previousStatePath);
    let state = current;
    if (
      current &&
      previous &&
      (current.generation !== previous.generation + 1 ||
        current.previousChecksum !== previous.checksum)
    )
      throw new Error("S3_STATE_CHAIN_INVALID");
    if (!current && existsSync(this.statePath)) {
      if (!previous) throw new Error("S3_STATE_CORRUPT");
      state = previous;
      this.#promotePrevious();
    }
    if (!state) {
      if (previous) {
        state = previous;
        this.#promotePrevious();
      } else if (existsSync(this.previousStatePath))
        throw new Error("S3_STATE_CORRUPT");
      else return;
    }
    this.proofKey = Buffer.from(state.payload.proofKey, "base64");
    for (const [name, map] of Object.entries(this.#mapEntries())) {
      map.clear();
      for (const [k, value] of state.payload.maps[name] ?? [])
        map.set(k, value);
    }
    this.#generation = state.generation;
    this.#stateHash = state.checksum;
  }
  #save(): void {
    const maps = Object.fromEntries(
        Object.entries(this.#mapEntries()).map(([name, map]) => [
          name,
          [...map.entries()],
        ]),
      ),
      payload: SerializedS3Payload = {
        proofKey: this.proofKey.toString("base64"),
        maps,
      },
      checksum = hash(payload),
      state: SerializedS3State = {
        schemaVersion: "s3.isolated-file-store.v2",
        generation: this.#generation + 1,
        previousChecksum: this.#stateHash || null,
        checksum,
        payload,
      },
      temporary = join(
        this.root,
        `.authority-state.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
      );
    this.#durableCreate(temporary, `${JSON.stringify(state)}\n`, 0o600);
    if (existsSync(this.statePath)) {
      if (existsSync(this.previousStatePath))
        unlinkSync(this.previousStatePath);
      renameSync(this.statePath, this.previousStatePath);
      this.#syncDirectory(this.root);
    }
    renameSync(temporary, this.statePath);
    this.#syncDirectory(this.root);
    this.#generation = state.generation;
    this.#stateHash = checksum;
  }
  #durableCreate(path: string, text: string, mode: number): void {
    if (existsSync(path)) throw new Error("S3_PATH_EXISTS");
    const fd = openSync(
      path,
      fsConstants.O_WRONLY |
        fsConstants.O_CREAT |
        fsConstants.O_EXCL |
        NOFOLLOW,
      mode,
    );
    try {
      writeSync(fd, text);
      fsyncSync(fd);
      const st = fstatSync(fd);
      if (st.uid !== currentUid() || modeBits(st.mode) !== mode)
        throw new Error("S3_FILE_AUTHORIZATION_DENIED");
    } finally {
      closeSync(fd);
    }
    this.#syncDirectory(this.root);
  }
  #readNoFollow(path: string): string {
    const fd = openSync(path, fsConstants.O_RDONLY | NOFOLLOW);
    try {
      const st = fstatSync(fd),
        buffer = Buffer.alloc(st.size);
      readSync(fd, buffer, 0, buffer.length, 0);
      return buffer.toString("utf8");
    } finally {
      closeSync(fd);
    }
  }
  #assertRegularOwned(path: string, mode: number): void {
    const st = lstatSync(path);
    if (
      !st.isFile() ||
      st.isSymbolicLink() ||
      st.uid !== currentUid() ||
      modeBits(st.mode) !== mode
    )
      throw new Error("S3_FILE_AUTHORIZATION_DENIED");
  }
  #assertAncestorsNoSymlink(path: string): void {
    let current = resolve(path);
    const pending: string[] = [];
    while (!existsSync(current)) {
      pending.push(current);
      const parent = resolve(current, "..");
      if (parent === current) break;
      current = parent;
    }
    while (true) {
      const st = lstatSync(current);
      if (st.isSymbolicLink()) throw new Error("S3_SYMLINK_FORBIDDEN");
      const parent = resolve(current, "..");
      if (parent === current) break;
      current = parent;
    }
    void pending;
  }
  #promotePrevious(): void {
    if (existsSync(this.statePath)) unlinkSync(this.statePath);
    renameSync(this.previousStatePath, this.statePath);
    fsyncSync(this.#rootFd);
  }
  #assertRootIdentity(): void {
    let pathStat;
    try {
      pathStat = lstatSync(this.root);
    } catch {
      throw new Error("S3_ROOT_IDENTITY_CHANGED");
    }
    const pinned = fstatSync(this.#rootFd);
    if (
      pathStat.isSymbolicLink() ||
      !pathStat.isDirectory() ||
      realpathSync(this.root) !== this.root ||
      pathStat.dev !== this.#rootIdentity.dev ||
      pathStat.ino !== this.#rootIdentity.ino ||
      pinned.dev !== this.#rootIdentity.dev ||
      pinned.ino !== this.#rootIdentity.ino ||
      pathStat.uid !== this.#rootIdentity.uid ||
      modeBits(pathStat.mode) !== this.#rootIdentity.mode
    )
      throw new Error("S3_ROOT_IDENTITY_CHANGED");
  }
  #directoryEntries(): string[] {
    return readdirSync(`/proc/self/fd/${this.#rootFd}`);
  }
  #syncDirectory(_path: string): void {
    fsyncSync(this.#rootFd);
  }
}

/** Default only for the frozen synthetic runner; all instances share restart/race semantics. */
const DEFAULT_SYNTHETIC_STORE = new IsolatedS3LifeGoalStore({
  resolveInitialAuthorityEpoch: () => 7,
});

/** Isolated synchronous authority kernel: no I/O, Agenda, provider, channel, tool, migration, or production wiring. */
export class IsolatedS3LifeGoalRepository {
  readonly counters: EffectCounters = {
    activities: 0,
    receipts: 0,
    reservations: 0,
    agenda: 0,
    canonicalEvents: 0,
    providerAttempts: 0,
    channelAttempts: 0,
    toolAttempts: 0,
    replacementActivities: 0,
    proposalResponses: 0,
    goalEvidenceWrites: 0,
    episodeResponsibilities: 0,
  };
  readonly #adapters: Set<string>;
  constructor(
    adapters: readonly string[] = ["synthetic:activity-adapter:v1"],
    readonly store: IsolatedS3LifeGoalStore = DEFAULT_SYNTHETIC_STORE,
  ) {
    this.#adapters = new Set(adapters);
  }

  registerAuthorityScope(scope: SoloScope): void {
    this.store.runExclusive(() => this.store.registerAuthorityScope(scope));
  }

  createGoal(input: CreateGoalInput): GoalCore {
    return this.store.runExclusive(() => this.#createGoal(input));
  }
  #createGoal(input: CreateGoalInput): GoalCore {
    this.#assertCurrentEpoch(input);
    if (input.targetUnits <= 0 || !Number.isInteger(input.targetUnits))
      throw new Error("GOAL_TARGET_INVALID");
    const k = key(input, input.goalId),
      old = this.store.goals.get(k);
    if (old) return clone(old);
    const goal: GoalCore = {
      ...input,
      status: "active",
      progressUnits: 0,
      revision: 0,
      committedEvidenceEventIds: [],
    };
    this.store.goals.set(k, goal);
    return clone(goal);
  }
  getGoal(scope: SoloScope, goalId: string): GoalCore | undefined {
    const g = this.store.goals.get(key(scope, goalId));
    if (!g) return undefined;
    this.#assertScope(scope, g);
    return clone(g);
  }
  setGoalStatus(
    scope: SoloScope,
    goalId: string,
    status: "active" | "paused" | "abandoned",
  ): GoalCore {
    return this.store.runExclusive(() =>
      this.#setGoalStatus(scope, goalId, status),
    );
  }
  #setGoalStatus(
    scope: SoloScope,
    goalId: string,
    status: "active" | "paused" | "abandoned",
  ): GoalCore {
    this.#assertCurrentEpoch(scope);
    const k = key(scope, goalId),
      g = this.store.goals.get(k);
    if (!g) throw new S3DomainError("SCOPE_DENIED");
    this.#assertScope(scope, g);
    const n = { ...g, status, revision: g.revision + 1 };
    this.store.goals.set(k, n);
    return clone(n);
  }
  createProposal(input: CreateProposalInput): ProposalLite {
    return this.store.runExclusive(() => this.#createProposal(input));
  }
  #createProposal(input: CreateProposalInput): ProposalLite {
    this.#assertCurrentEpoch(input);
    if (input.expiresAt <= input.createdAt)
      throw new Error("PROPOSAL_WINDOW_INVALID");
    const k = key(input, input.proposalId),
      old = this.store.proposals.get(k);
    if (old) return clone(old);
    const p: ProposalLite = { ...input, status: "pending", revision: 0 };
    this.store.proposals.set(k, p);
    return clone(p);
  }
  getProposal(scope: SoloScope, id: string) {
    const p = this.store.proposals.get(key(scope, id));
    if (!p) return undefined;
    this.#assertScope(scope, p);
    return clone(p);
  }
  respondProposal(
    scope: SoloScope,
    id: string,
    response: "silence" | "decline",
    responseNaturalKey: string,
    at: number,
  ): ProposalLite {
    return this.store.runExclusive(() =>
      this.#respondProposal(scope, id, response, responseNaturalKey, at),
    );
  }
  #respondProposal(
    scope: SoloScope,
    id: string,
    response: "silence" | "decline",
    responseNaturalKey: string,
    _at: number,
  ): ProposalLite {
    this.#assertCurrentEpoch(scope);
    const k = key(scope, id),
      p = this.store.proposals.get(k);
    if (!p) throw new S3DomainError("SCOPE_DENIED");
    this.#assertScope(scope, p);
    if (response === "silence") return clone(p);
    if (p.status === "declined" && p.responseNaturalKey === responseNaturalKey)
      return clone(p);
    if (p.status !== "pending") throw new S3DomainError("PROPOSAL_NOT_PENDING");
    const n = {
      ...p,
      status: "declined" as const,
      revision: p.revision + 1,
      responseNaturalKey,
    };
    this.store.proposals.set(k, n);
    this.counters.proposalResponses++;
    return clone(n);
  }

  admitActivity(command: ActivityCommand): ActivityReceipt | undefined {
    return this.store.runExclusive(() => this.#admitActivity(command));
  }
  #admitActivity(command: ActivityCommand): ActivityReceipt | undefined {
    this.#assertSolo(command.actorId, command.participants);
    const currentEpoch = this.store.currentAuthorityEpoch(command);
    if (currentEpoch === undefined) throw new S3DomainError("SCOPE_DENIED");
    if (currentEpoch !== command.authorityEpoch) return undefined;
    const fingerprint = hash(command),
      nk = key(command, command.commandNaturalKey),
      replay = this.store.receiptsByNaturalKey.get(nk);
    if (replay) {
      if (replay.payloadHash !== fingerprint)
        throw new S3DomainError("IDEMPOTENCY_PAYLOAD_MISMATCH");
      return { ...clone(replay), replayed: true };
    }
    let trace: LifeActivityW7A["proposalCausalTrace"];
    if (command.proposalAcceptance) {
      const p = this.store.proposals.get(
        key(command, command.proposalAcceptance.proposalId),
      );
      if (!p) throw new S3DomainError("SCOPE_DENIED");
      this.#assertScope(command, p);
      if (command.proposalAcceptance.acceptedAt >= p.expiresAt)
        throw new S3DomainError("PROPOSAL_EXPIRED");
      if (p.status !== "pending")
        throw new S3DomainError("PROPOSAL_NOT_PENDING");
      trace = {
        proposalId: p.proposalId,
        proposalRevision: p.revision,
        responseNaturalKey: command.proposalAcceptance.responseNaturalKey,
        acceptedAt: command.proposalAcceptance.acceptedAt,
      };
    }
    const aggregateId = command.aggregateId ?? command.activityId,
      ak = key(command, aggregateId),
      old = this.store.activities.get(ak);
    if (old) {
      this.#assertScope(command, old);
      if (
        command.activityId !== old.activityId ||
        old.revision !== command.expectedRevision
      )
        throw new S3DomainError("AGGREGATE_REVISION_CONFLICT");
    } else if (command.expectedRevision !== 0)
      throw new S3DomainError("AGGREGATE_REVISION_CONFLICT");
    if (command.goalId) {
      const g = this.store.goals.get(key(command, command.goalId));
      if (!g) throw new S3DomainError("SCOPE_DENIED");
      this.#assertScope(command, g);
      if (g.status !== "active") throw new S3DomainError("GOAL_NOT_ACTIVE");
    }
    // Re-read the epoch immediately before the atomic publication boundary.
    this.#assertCurrentEpoch(command);
    const receipt: ActivityReceipt = {
      ...this.#scope(command),
      receiptId: `s3r_${hash({ nk, fingerprint }).slice(0, 32)}`,
      commandNaturalKey: command.commandNaturalKey,
      payloadHash: fingerprint,
      activityId: command.activityId,
      aggregateId,
      aggregateRevisionAtAdmission: command.expectedRevision,
      generation: 0,
      attemptToken: `s3a_${hash({ nk, fingerprint, g: 0 }).slice(0, 32)}`,
      replayed: false,
    };
    const activity: LifeActivityW7A = old
      ? {
          ...old,
          status: "scheduled",
          scheduledFor: command.scheduledFor,
          goalId: command.goalId ?? old.goalId,
          revision: old.revision,
        }
      : {
          schemaVersion: "s3.life-activity.w7a.v1",
          activityId: command.activityId,
          aggregateId,
          participants: [command.actorId],
          kind: command.kind,
          status: "scheduled",
          revision: 0,
          scheduledFor: command.scheduledFor,
          goalId: command.goalId,
          proposalId: trace?.proposalId,
          proposalCausalTrace: trace,
          ...this.#scope(command),
        };
    // Synchronous store publication is one JS critical section: no await can split uniqueness/CAS.
    if (this.store.receiptsByNaturalKey.has(nk))
      return this.#admitActivity(command);
    if (trace) {
      const pk = key(command, trace.proposalId),
        p = this.store.proposals.get(pk)!;
      this.store.proposals.set(pk, {
        ...p,
        status: "accepted",
        revision: p.revision + 1,
        responseNaturalKey: trace.responseNaturalKey,
        acceptedAt: trace.acceptedAt,
      });
      this.counters.proposalResponses++;
    }
    this.store.activities.set(ak, activity);
    this.store.receiptsByNaturalKey.set(nk, receipt);
    this.store.receiptsById.set(receipt.receiptId, receipt);
    if (!old) this.counters.activities++;
    this.counters.receipts++;
    return clone(receipt);
  }

  issueOutcomeObservation(
    receiptId: string,
    adapterId: string,
    input: Omit<
      ActivityOutcomeObservation,
      "receiptId" | "adapterId" | "proof"
    >,
  ): ActivityOutcomeObservation {
    const r = this.store.receiptsById.get(receiptId);
    if (!r || !this.#adapters.has(adapterId))
      throw new S3DomainError("UNTRUSTED_OBSERVATION");
    const unsigned = { ...input, receiptId, adapterId };
    return { ...unsigned, proof: this.#sign(unsigned) };
  }

  commitOutcome(input: OutcomeInput): {
    event: CommittedActivityEvent;
    activity: LifeActivityW7A;
    goal?: GoalCore;
    replayed: boolean;
  } {
    return this.store.runExclusive(() => this.#commitOutcome(input));
  }
  #commitOutcome({ receiptId, observation }: OutcomeInput): {
    event: CommittedActivityEvent;
    activity: LifeActivityW7A;
    goal?: GoalCore;
    replayed: boolean;
  } {
    const prior = this.store.eventsByObservation.get(observation.observationId);
    if (prior) {
      if (
        this.store.observationHashes.get(observation.observationId) !==
        hash(observation)
      )
        throw new S3DomainError("IDEMPOTENCY_PAYLOAD_MISMATCH");
      return {
        ...clone(this.store.settlements.get(observation.observationId)!),
        replayed: true,
      };
    }
    const r = this.store.receiptsById.get(receiptId);
    if (!r) throw new S3DomainError("ATTEMPT_FENCED");
    const { proof, ...unsigned } = observation;
    if (
      !this.#adapters.has(observation.adapterId) ||
      this.#sign(unsigned) !== proof
    )
      throw new S3DomainError("UNTRUSTED_OBSERVATION");
    if (
      observation.receiptId !== receiptId ||
      observation.activityId !== r.activityId ||
      observation.aggregateId !== r.aggregateId ||
      observation.actorId !== r.actorId ||
      observation.authorityEpoch !== r.authorityEpoch ||
      observation.generation !== r.generation ||
      observation.attemptToken !== r.attemptToken
    )
      throw new S3DomainError("ATTEMPT_FENCED");
    if (
      !Number.isInteger(observation.progressUnits) ||
      observation.progressUnits < 0
    )
      throw new S3DomainError("UNTRUSTED_OBSERVATION");
    this.#assertCurrentEpoch(r);
    const ak = key(r, r.aggregateId),
      a = this.store.activities.get(ak);
    if (!a) throw new S3DomainError("SCOPE_DENIED");
    this.#assertScope(r, a);
    if (a.revision !== r.aggregateRevisionAtAdmission)
      throw new S3DomainError("AGGREGATE_REVISION_CONFLICT");
    const revision = a.revision + 1,
      event: CommittedActivityEvent = {
        eventId: `s3e_${hash({ receiptId, observation }).slice(0, 32)}`,
        activityId: a.activityId,
        aggregateId: a.aggregateId,
        aggregateRevision: revision,
        outcome: observation.outcome,
        progressUnits:
          observation.outcome === "partial" ||
          observation.outcome === "completed"
            ? observation.progressUnits
            : 0,
        occurredAt: observation.occurredAt,
        observationId: observation.observationId,
        ...this.#scope(a),
      },
      next = {
        ...a,
        status: observation.outcome,
        revision,
        lastCommittedEventId: event.eventId,
      };
    if (next.goalId && event.progressUnits > 0) {
      const g = this.store.goals.get(key(next, next.goalId));
      if (!g || g.status !== "active")
        throw new S3DomainError("GOAL_NOT_ACTIVE");
    }
    // Recheck both epoch and aggregate CAS at the publication boundary.
    this.#assertCurrentEpoch(r);
    if (
      this.store.activities.get(ak)?.revision !== r.aggregateRevisionAtAdmission
    )
      throw new S3DomainError("AGGREGATE_REVISION_CONFLICT");
    this.store.activities.set(ak, next);
    this.store.eventsByObservation.set(observation.observationId, event);
    this.store.observationHashes.set(
      observation.observationId,
      hash(observation),
    );
    this.counters.canonicalEvents++;
    let goal: GoalCore | undefined;
    if (next.goalId && event.progressUnits > 0) {
      const gk = key(next, next.goalId),
        g = this.store.goals.get(gk)!;
      const progressUnits = Math.min(
        g.targetUnits,
        g.progressUnits + event.progressUnits,
      );
      goal = {
        ...g,
        progressUnits,
        status: progressUnits === g.targetUnits ? "achieved" : "active",
        revision: g.revision + 1,
        committedEvidenceEventIds: [
          ...g.committedEvidenceEventIds,
          event.eventId,
        ],
      };
      this.store.goals.set(gk, goal);
      this.counters.goalEvidenceWrites++;
    }
    const settlement = {
      event: clone(event),
      activity: clone(next),
      goal: goal && clone(goal),
    };
    this.store.settlements.set(observation.observationId, settlement);
    return { ...clone(settlement), replayed: false };
  }

  projectSharedEpisode(input: EpisodeInput): {
    episode: SharedEpisode;
    counted: boolean;
  } {
    return this.store.runExclusive(() => this.#projectSharedEpisode(input));
  }
  #projectSharedEpisode(input: EpisodeInput): {
    episode: SharedEpisode;
    counted: boolean;
  } {
    this.#assertCurrentEpoch(input.scope);
    const naturalKey = hash({
        revision: S3_CONTRACT_REVISION,
        realmId: input.scope.realmId,
        worldId: input.scope.worldId,
        actorId: input.scope.actorId,
        sourceCommittedEventId: input.sourceCommittedEventId,
        episodeKind: input.episodeKind,
      }),
      old = this.store.episodes.get(naturalKey);
    if (old) {
      if (!old.surfaces.includes(input.surface)) {
        const n = { ...old, surfaces: [...old.surfaces, input.surface] };
        this.store.episodes.set(naturalKey, n);
        return { episode: clone(n), counted: false };
      }
      return { episode: clone(old), counted: false };
    }
    const event = [...this.store.eventsByObservation.values()].find(
      (e) =>
        e.eventId === input.sourceCommittedEventId &&
        e.realmId === input.scope.realmId &&
        e.worldId === input.scope.worldId &&
        e.actorId === input.scope.actorId,
    );
    if (!event) throw new S3DomainError("SCOPE_DENIED");
    const episode: SharedEpisode = {
      episodeId: `s3ep_${naturalKey.slice(0, 32)}`,
      naturalKey,
      realmId: input.scope.realmId,
      worldId: input.scope.worldId,
      actorId: input.scope.actorId,
      sourceCommittedEventId: input.sourceCommittedEventId,
      episodeKind: input.episodeKind,
      surfaces: [input.surface],
    };
    this.store.episodes.set(naturalKey, episode);
    this.counters.episodeResponsibilities++;
    return { episode: clone(episode), counted: true };
  }
  getActivity(scope: SoloScope, aggregateId: string) {
    const a = this.store.activities.get(key(scope, aggregateId));
    if (!a) return undefined;
    this.#assertScope(scope, a);
    return clone(a);
  }
  #assertSolo(actorId: number, p: readonly number[]) {
    if (p.length !== 1 || p[0] !== actorId || new Set(p).size !== p.length)
      throw new S3DomainError("W8_MULTI_PARTICIPANT_NOT_AUTHORIZED");
  }
  #assertCurrentEpoch(scope: SoloScope) {
    const current = this.store.currentAuthorityEpoch(scope);
    if (current === undefined) throw new S3DomainError("SCOPE_DENIED");
    if (current !== scope.authorityEpoch)
      throw new S3DomainError("AUTHORITY_EPOCH_STALE");
  }
  #assertScope(a: SoloScope, b: SoloScope) {
    if (
      a.realmId !== b.realmId ||
      a.worldId !== b.worldId ||
      a.actorId !== b.actorId
    )
      throw new S3DomainError("SCOPE_DENIED");
    if (a.authorityEpoch !== b.authorityEpoch)
      throw new S3DomainError("AUTHORITY_EPOCH_STALE");
  }
  #scope(s: SoloScope): SoloScope {
    return {
      realmId: s.realmId,
      worldId: s.worldId,
      actorId: s.actorId,
      authorityEpoch: s.authorityEpoch,
    };
  }
  #sign(v: unknown) {
    return createHmac("sha256", this.store.proofKey)
      .update(canonical(v))
      .digest("hex");
  }
}
