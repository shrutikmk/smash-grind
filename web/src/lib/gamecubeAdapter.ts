/** Nintendo Co., Ltd — official Wii U / Switch GameCube adapter (WUP-028). */
export const NINTENDO_VENDOR_ID = 0x057e;
export const OFFICIAL_GC_ADAPTER_PRODUCT_ID = 0x0337;

/** HID output report that starts the adapter polling the four ports. */
const INIT_REPORT_ID = 0x13;
/** HID input report that carries 4 × 9-byte port payloads. */
const INPUT_REPORT_ID = 0x21;

const PORT_COUNT = 4;
const PORT_BYTES = 9;
const PORT_PAYLOAD_BYTES = PORT_COUNT * PORT_BYTES;

const GRANTED_KEY = "smash-grind.gc-adapter.granted";

export type ControllerKind = "none" | "wired" | "wireless";

export type AdapterPort = {
  port: 1 | 2 | 3 | 4;
  kind: ControllerKind;
};

export type GamecubePadState = {
  a: boolean;
  b: boolean;
  x: boolean;
  y: boolean;
  z: boolean;
  l: boolean;
  r: boolean;
  start: boolean;
  dpadLeft: boolean;
  dpadRight: boolean;
  dpadDown: boolean;
  dpadUp: boolean;
  stickX: number;
  stickY: number;
  cStickX: number;
  cStickY: number;
  triggerL: number;
  triggerR: number;
};

export const EMPTY_GC_PAD: GamecubePadState = {
  a: false,
  b: false,
  x: false,
  y: false,
  z: false,
  l: false,
  r: false,
  start: false,
  dpadLeft: false,
  dpadRight: false,
  dpadDown: false,
  dpadUp: false,
  stickX: 128,
  stickY: 128,
  cStickX: 128,
  cStickY: 128,
  triggerL: 0,
  triggerR: 0,
};

export type GamecubeAdapterState = {
  supported: boolean;
  granted: boolean;
  adapterDetected: boolean;
  controllerDetected: boolean;
  productName: string | null;
  ports: AdapterPort[];
  /** First connected port's full pad report (null if none). */
  pad: GamecubePadState | null;
  activePort: 1 | 2 | 3 | 4 | null;
  error: string | null;
  busy: boolean;
};

export const EMPTY_PORTS: AdapterPort[] = [
  { port: 1, kind: "none" },
  { port: 2, kind: "none" },
  { port: 3, kind: "none" },
  { port: 4, kind: "none" },
];

const INITIAL_STATE: GamecubeAdapterState = {
  supported: typeof navigator !== "undefined" && Boolean(navigator.hid),
  granted: false,
  adapterDetected: false,
  controllerDetected: false,
  productName: null,
  ports: EMPTY_PORTS,
  pad: null,
  activePort: null,
  error: null,
  busy: false,
};

export function isOfficialNintendoGamecubeAdapter(device: HIDDevice): boolean {
  return device.vendorId === NINTENDO_VENDOR_ID && device.productId === OFFICIAL_GC_ADAPTER_PRODUCT_ID;
}

export function identifyControllerKind(status: number): ControllerKind {
  if (status & (1 << 4)) return "wired";
  if (status & (1 << 5)) return "wireless";
  return "none";
}

function portBodyOffset(reportId: number, bytes: Uint8Array): number {
  const looksRaw = bytes.length >= PORT_PAYLOAD_BYTES + 1 && bytes[0] === INPUT_REPORT_ID;
  if (looksRaw && (reportId === 0 || reportId === INPUT_REPORT_ID || bytes.length === PORT_PAYLOAD_BYTES + 1)) {
    return 1;
  }
  return 0;
}

export function parseAdapterPorts(reportId: number, bytes: Uint8Array): AdapterPort[] | null {
  const offset = portBodyOffset(reportId, bytes);
  if (bytes.length < offset + PORT_PAYLOAD_BYTES) return null;
  if (reportId !== 0 && reportId !== INPUT_REPORT_ID) return null;

  return EMPTY_PORTS.map((slot, index) => ({
    port: slot.port,
    kind: identifyControllerKind(bytes[offset + index * PORT_BYTES] ?? 0),
  }));
}

/** Parse one port's 9-byte payload into a pad state. */
export function parsePortPad(bytes: Uint8Array, offset: number): GamecubePadState {
  const b0 = bytes[offset] ?? 0;
  const b1 = bytes[offset + 1] ?? 0;
  const b2 = bytes[offset + 2] ?? 0;
  if (identifyControllerKind(b0) === "none") {
    return { ...EMPTY_GC_PAD };
  }
  return {
    a: Boolean(b1 & 0x01),
    b: Boolean(b1 & 0x02),
    x: Boolean(b1 & 0x04),
    y: Boolean(b1 & 0x08),
    dpadLeft: Boolean(b1 & 0x10),
    dpadRight: Boolean(b1 & 0x20),
    dpadDown: Boolean(b1 & 0x40),
    dpadUp: Boolean(b1 & 0x80),
    start: Boolean(b2 & 0x01),
    z: Boolean(b2 & 0x02),
    r: Boolean(b2 & 0x04),
    l: Boolean(b2 & 0x08),
    stickX: bytes[offset + 3] ?? 128,
    stickY: bytes[offset + 4] ?? 128,
    cStickX: bytes[offset + 5] ?? 128,
    cStickY: bytes[offset + 6] ?? 128,
    triggerL: bytes[offset + 7] ?? 0,
    triggerR: bytes[offset + 8] ?? 0,
  };
}

export function parseAdapterReport(
  reportId: number,
  bytes: Uint8Array,
): { ports: AdapterPort[]; pad: GamecubePadState | null; activePort: 1 | 2 | 3 | 4 | null } | null {
  const offset = portBodyOffset(reportId, bytes);
  if (bytes.length < offset + PORT_PAYLOAD_BYTES) return null;
  if (reportId !== 0 && reportId !== INPUT_REPORT_ID) return null;

  const ports = EMPTY_PORTS.map((slot, index) => ({
    port: slot.port,
    kind: identifyControllerKind(bytes[offset + index * PORT_BYTES] ?? 0),
  }));

  let activePort: 1 | 2 | 3 | 4 | null = null;
  let pad: GamecubePadState | null = null;
  for (let i = 0; i < PORT_COUNT; i++) {
    if (ports[i]!.kind !== "none") {
      activePort = ports[i]!.port;
      pad = parsePortPad(bytes, offset + i * PORT_BYTES);
      break;
    }
  }
  return { ports, pad, activePort };
}

function portsChanged(a: AdapterPort[], b: AdapterPort[]): boolean {
  return a.some((port, i) => port.kind !== b[i]?.kind);
}

function padChanged(a: GamecubePadState | null, b: GamecubePadState | null): boolean {
  if (a === b) return false;
  if (!a || !b) return true;
  return (
    a.a !== b.a ||
    a.b !== b.b ||
    a.x !== b.x ||
    a.y !== b.y ||
    a.z !== b.z ||
    a.l !== b.l ||
    a.r !== b.r ||
    a.start !== b.start ||
    a.dpadLeft !== b.dpadLeft ||
    a.dpadRight !== b.dpadRight ||
    a.dpadDown !== b.dpadDown ||
    a.dpadUp !== b.dpadUp ||
    a.stickX !== b.stickX ||
    a.stickY !== b.stickY ||
    a.cStickX !== b.cStickX ||
    a.cStickY !== b.cStickY ||
    a.triggerL !== b.triggerL ||
    a.triggerR !== b.triggerR
  );
}

function readGrantedFlag(): boolean {
  try {
    return window.localStorage.getItem(GRANTED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeGrantedFlag(): void {
  try {
    window.localStorage.setItem(GRANTED_KEY, "1");
  } catch {
    /* private mode */
  }
}

function hidUnavailableMessage(): string {
  return "WebHID is unavailable in this browser. Use Chrome or Edge on this machine.";
}

type Listener = (state: GamecubeAdapterState) => void;

/**
 * Watches for the official Nintendo GameCube adapter over WebHID.
 * Streams full per-port pad reports for the B0XX studio test step.
 */
export class GamecubeAdapterHandler {
  private state: GamecubeAdapterState = { ...INITIAL_STATE, ports: EMPTY_PORTS };
  private readonly listeners = new Set<Listener>();
  private refs = 0;
  private bound = false;
  private device: HIDDevice | null = null;
  private rafPending = false;
  private pendingReport: { ports: AdapterPort[]; pad: GamecubePadState | null; activePort: 1 | 2 | 3 | 4 | null } | null =
    null;

  getState(): GamecubeAdapterState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    this.refs += 1;
    if (this.refs !== 1) return;
    this.patch({
      supported: Boolean(navigator.hid),
      granted: readGrantedFlag(),
      error: navigator.hid ? this.state.error : hidUnavailableMessage(),
    });
    if (!navigator.hid) return;
    this.bindHid();
    void this.scan();
  }

  stop(): void {
    this.refs = Math.max(0, this.refs - 1);
    if (this.refs !== 0) return;
    this.unbindHid();
    void this.release().then(() => this.dropDevice());
  }

  async requestAccess(): Promise<void> {
    if (!navigator.hid) {
      this.patch({ supported: false, error: hidUnavailableMessage() });
      return;
    }
    this.patch({ busy: true, error: null });
    try {
      const picked = await navigator.hid.requestDevice({
        filters: [{ vendorId: NINTENDO_VENDOR_ID, productId: OFFICIAL_GC_ADAPTER_PRODUCT_ID }],
      });
      const adapter = picked.find(isOfficialNintendoGamecubeAdapter) ?? null;
      if (!adapter) {
        this.patch({ busy: false });
        return;
      }
      writeGrantedFlag();
      this.patch({ granted: true });
      await this.claim(adapter);
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") {
        this.patch({ busy: false });
        return;
      }
      this.patch({ busy: false, error: toErrorMessage(error, "Could not request the GameCube adapter.") });
    }
  }

  private bindHid(): void {
    if (this.bound || !navigator.hid) return;
    this.bound = true;
    navigator.hid.addEventListener("connect", this.onConnect);
    navigator.hid.addEventListener("disconnect", this.onDisconnect);
  }

  private unbindHid(): void {
    if (!this.bound || !navigator.hid) return;
    this.bound = false;
    navigator.hid.removeEventListener("connect", this.onConnect);
    navigator.hid.removeEventListener("disconnect", this.onDisconnect);
  }

  private onConnect = (event: HIDConnectionEvent): void => {
    if (!isOfficialNintendoGamecubeAdapter(event.device)) return;
    writeGrantedFlag();
    this.patch({ granted: true });
    void this.claim(event.device);
  };

  private onDisconnect = (event: HIDConnectionEvent): void => {
    if (this.device && event.device !== this.device) return;
    if (!isOfficialNintendoGamecubeAdapter(event.device)) return;
    event.device.removeEventListener("inputreport", this.onReport);
    this.dropDevice();
  };

  private onReport = (event: HIDInputReportEvent): void => {
    if (this.device && event.device !== this.device) return;
    const bytes = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
    const parsed = parseAdapterReport(event.reportId, bytes);
    if (!parsed) return;
    this.pendingReport = parsed;
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      const next = this.pendingReport;
      this.pendingReport = null;
      if (!next) return;
      const kindChanged = portsChanged(this.state.ports, next.ports);
      const padDiff = padChanged(this.state.pad, next.pad);
      if (!kindChanged && !padDiff && this.state.adapterDetected) return;
      this.patch({
        adapterDetected: true,
        controllerDetected: next.ports.some((port) => port.kind !== "none"),
        ports: next.ports,
        pad: next.pad,
        activePort: next.activePort,
        error: null,
      });
    });
  };

  private async scan(): Promise<void> {
    if (!navigator.hid) return;
    try {
      const devices = await navigator.hid.getDevices();
      const adapter = devices.find(isOfficialNintendoGamecubeAdapter);
      if (!adapter) return;
      writeGrantedFlag();
      this.patch({ granted: true });
      await this.claim(adapter);
    } catch (error) {
      this.patch({ error: toErrorMessage(error, "Could not list HID devices.") });
    }
  }

  private async claim(device: HIDDevice): Promise<void> {
    if (this.device === device && device.opened) {
      this.patch({
        adapterDetected: true,
        productName: device.productName || "WUP-028",
        busy: false,
        error: null,
      });
      return;
    }
    if (this.device && this.device !== device) await this.release();
    this.device = device;
    try {
      if (!device.opened) await device.open();
      device.removeEventListener("inputreport", this.onReport);
      device.addEventListener("inputreport", this.onReport);
      this.patch({
        adapterDetected: true,
        granted: true,
        productName: device.productName || "WUP-028",
        busy: false,
        error: null,
      });
    } catch (error) {
      device.removeEventListener("inputreport", this.onReport);
      this.device = null;
      this.patch({
        adapterDetected: false,
        controllerDetected: false,
        ports: EMPTY_PORTS,
        pad: null,
        activePort: null,
        productName: null,
        busy: false,
        error: toErrorMessage(error, "Could not open the GameCube adapter."),
      });
      return;
    }
    try {
      await this.sendInit(device);
    } catch (error) {
      this.patch({
        error: toErrorMessage(error, "Adapter detected, but it did not start polling."),
      });
    }
  }

  private async sendInit(device: HIDDevice): Promise<void> {
    try {
      await device.sendReport(INIT_REPORT_ID, new Uint8Array([0x00]));
    } catch {
      await device.sendReport(INIT_REPORT_ID, new Uint8Array());
    }
  }

  private async release(): Promise<void> {
    const device = this.device;
    if (!device) return;
    device.removeEventListener("inputreport", this.onReport);
    this.device = null;
    if (device.opened) {
      try {
        await device.close();
      } catch {
        /* already gone */
      }
    }
  }

  private dropDevice(): void {
    this.device = null;
    this.patch({
      adapterDetected: false,
      controllerDetected: false,
      productName: null,
      ports: EMPTY_PORTS,
      pad: null,
      activePort: null,
      busy: false,
    });
  }

  private patch(partial: Partial<GamecubeAdapterState>): void {
    const next: GamecubeAdapterState = { ...this.state, ...partial };
    if (
      next.supported === this.state.supported &&
      next.granted === this.state.granted &&
      next.adapterDetected === this.state.adapterDetected &&
      next.controllerDetected === this.state.controllerDetected &&
      next.productName === this.state.productName &&
      next.error === this.state.error &&
      next.busy === this.state.busy &&
      next.activePort === this.state.activePort &&
      !portsChanged(this.state.ports, next.ports) &&
      !padChanged(this.state.pad, next.pad)
    ) {
      return;
    }
    this.state = next;
    for (const listener of this.listeners) listener(next);
  }
}

function toErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export const gamecubeAdapter = new GamecubeAdapterHandler();
