import { useEffect, useMemo, useState } from "react";
import {
  launchPayload,
  loadExamplePayload,
  readFileAsUint8Array,
  requestRcmDevice,
  webUsbSupported,
} from "../lib/fusee";
import {
  HEKATE_REPO_URL,
  fetchLatestHekate,
  loadLatestHekatePayload,
  type HekateRelease,
} from "../lib/hekate";
import "./SwitchPage.css";

type PayloadKind = "example" | "hekate" | "uploaded";
type HekateState = "loading" | "ready" | "error";

const UDEV_RULE = `SUBSYSTEM=="usb", ATTR{idVendor}=="0955", MODE="0664", GROUP="plugdev"`;

function isWindows(): boolean {
  return typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
}

function formatPublished(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function formatBytes(size: number): string {
  if (!size) return "";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function SwitchPage() {
  const usbOk = useMemo(() => webUsbSupported(), []);
  const windows = useMemo(() => isWindows(), []);
  const [payloadKind, setPayloadKind] = useState<PayloadKind>("example");
  const [uploadName, setUploadName] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [log, setLog] = useState("");
  const [busy, setBusy] = useState(false);
  const [hekate, setHekate] = useState<HekateRelease | null>(null);
  const [hekateState, setHekateState] = useState<HekateState>("loading");
  const [hekateError, setHekateError] = useState("");
  const [hekateNonce, setHekateNonce] = useState(0);

  useEffect(() => {
    let cancel = false;
    setHekateState("loading");
    setHekateError("");
    fetchLatestHekate()
      .then((release) => {
        if (cancel) return;
        setHekate(release);
        setHekateState("ready");
      })
      .catch((err) => {
        if (cancel) return;
        setHekate(null);
        setHekateError(err instanceof Error ? err.message : "Couldn't reach the Hekate repo.");
        setHekateState("error");
      });
    return () => {
      cancel = true;
    };
  }, [hekateNonce]);

  const appendLog = (line: string) => {
    setLog((prev) => (prev ? `${prev}\n${line}` : line));
  };

  const onPickFile = (file: File | null) => {
    setUploadFile(file);
    setUploadName(file?.name ?? null);
    if (file) setPayloadKind("uploaded");
  };

  const onLaunch = async () => {
    setBusy(true);
    try {
      appendLog("Requesting access to device...");
      const device = await requestRcmDevice();

      let payload: Uint8Array;
      if (payloadKind === "example") {
        appendLog("Preparing to launch fusee.bin...");
        payload = await loadExamplePayload();
      } else if (payloadKind === "hekate") {
        if (!hekate) {
          appendLog(hekateError || "Latest Hekate isn't available yet.");
          return;
        }
        appendLog(`Preparing to launch ${hekate.asset.name}...`);
        payload = await loadLatestHekatePayload();
      } else {
        if (!uploadFile) {
          window.alert("You need to upload a file, to use an uploaded file.");
          return;
        }
        appendLog(`Preparing to launch ${uploadFile.name}...`);
        payload = await readFileAsUint8Array(uploadFile);
      }

      await launchPayload(device, payload, appendLog);
      appendLog("If all went well, the payload launched.");
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      if (err.name === "NotFoundError") {
        appendLog("No device selected.");
        return;
      }
      appendLog(err.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="switch-desk">
      <header className="switch-desk__bar">
        <div className="switch-desk__brand">
          <h1>Switch</h1>
          <p>Web Fusée launcher</p>
        </div>
        <span className={`switch-desk__usb ${usbOk ? "switch-desk__usb--on" : ""}`}>
          <span className="switch-desk__dot" />
          {usbOk ? "WebUSB" : "No WebUSB"}
        </span>
      </header>

      <main className="switch-desk__main">
        {windows ? (
          <p className="switch-desk__error">
            This does not work on Windows — Chrome’s WebUSB implementation cannot talk to the Switch
            in RCM.
          </p>
        ) : null}
        {!usbOk ? (
          <p className="switch-desk__error">
            WebUSB is missing. Use Chrome (or another Chromium browser) on Linux, macOS, Android, or
            a Chromebook.
          </p>
        ) : null}

        <div className="switch-desk__grid">
          <section className="switch-desk__panel">
            <h2>Instructions</h2>
            <ol className="switch-desk__olist">
              <li>Put the Switch in RCM, and connect it to your device.</li>
              <li>Select the latest Hekate, the example payload, or upload one.</li>
              <li>Press ‘Do the thing!’</li>
              <li>
                On the consent screen that appears, select <strong>APX</strong> and hit confirm.
              </li>
              <li>If all goes well, the payload will launch!</li>
            </ol>

            <details className="switch-desk__more">
              <summary>Random stuff</summary>
              <ul className="switch-desk__ulist">
                <li>
                  This is pretty poorly tested. I just kind wrote it and whatever. I'm not
                  responsible if anything goes wrong!
                </li>
                <li>
                  This does <strong>not</strong> work on Windows due to a limitation in Chrome’s
                  WebUSB implementation (and probably other reasons).
                </li>
                <li>
                  This does not currently work in any browser but Chrome, because they don’t implement
                  WebUSB.
                </li>
                <li>
                  On Linux, you might get an access denied error. If you do, create{" "}
                  <code>/etc/udev/rules.d/50-switch.rules</code> with:
                  <pre className="switch-desk__pre">{UDEV_RULE}</pre>
                </li>
                <li>
                  This has been tested and appears to work on Linux, OSX, Android (unrooted), and
                  Chromebooks. Your mileage may vary.
                </li>
              </ul>

              <p className="switch-desk__credit">
                Fusee Launcher ported to JavaScript using WebUSB —{" "}
                <a href="https://github.com/atlas44/web-fusee-launcher" target="_blank" rel="noreferrer">
                  atlas44/web-fusee-launcher
                </a>
                , from{" "}
                <a href="https://github.com/reswitched/fusee-launcher" target="_blank" rel="noreferrer">
                  fusee-launcher
                </a>
                . Thanks to ktemkin and ReSwitched for Fusée Gelée and a ton of other things!
              </p>
            </details>
          </section>

          <section className="switch-desk__panel">
            <div className="switch-desk__hekate">
              <div className="switch-desk__hekate-head">
                <h2>Hekate</h2>
                {hekateState === "ready" && hekate ? (
                  <span className="switch-desk__tag">{hekate.tag}</span>
                ) : null}
              </div>
              {hekateState === "loading" ? (
                <p className="switch-desk__hekate-meta">Checking the latest release…</p>
              ) : null}
              {hekateState === "error" ? (
                <p className="switch-desk__hekate-meta">{hekateError}</p>
              ) : null}
              {hekate ? (
                <p className="switch-desk__hekate-meta">
                  {hekate.nyx ? `Nyx ${hekate.nyx}` : hekate.name}
                  {hekate.publishedAt ? ` · ${formatPublished(hekate.publishedAt)}` : ""}
                  {hekate.asset.size ? ` · ${formatBytes(hekate.asset.size)}` : ""}
                </p>
              ) : null}
              <p className="switch-desk__hekate-links">
                <a href={hekate?.repoUrl ?? HEKATE_REPO_URL} target="_blank" rel="noreferrer">
                  CTCaer/hekate
                </a>
                {hekate ? (
                  <a href={hekate.htmlUrl} target="_blank" rel="noreferrer">
                    Release
                  </a>
                ) : null}
                {hekate ? (
                  <a href={hekate.asset.downloadUrl} target="_blank" rel="noreferrer">
                    {hekate.asset.name}
                  </a>
                ) : null}
                {hekateState === "error" ? (
                  <button type="button" onClick={() => setHekateNonce((n) => n + 1)}>
                    Check again
                  </button>
                ) : null}
              </p>
            </div>

            <h2>Payload</h2>
            <form
              className="switch-desk__form"
              onSubmit={(e) => {
                e.preventDefault();
                void onLaunch();
              }}
            >
              <label className="switch-desk__choice">
                <input
                  type="radio"
                  name="payload"
                  value="hekate"
                  checked={payloadKind === "hekate"}
                  disabled={hekateState !== "ready"}
                  onChange={() => setPayloadKind("hekate")}
                />
                <span>
                  Latest Hekate
                  {hekate ? ` (${hekate.tag})` : ""}
                </span>
              </label>

              <label className="switch-desk__choice">
                <input
                  type="radio"
                  name="payload"
                  value="example"
                  checked={payloadKind === "example"}
                  onChange={() => setPayloadKind("example")}
                />
                <span>Example payload (fusee.bin)</span>
              </label>

              <label className="switch-desk__choice">
                <input
                  type="radio"
                  name="payload"
                  value="uploaded"
                  checked={payloadKind === "uploaded"}
                  onChange={() => setPayloadKind("uploaded")}
                />
                <span>Upload payload:</span>
              </label>

              <label className="switch-desk__file">
                <span>{uploadName ?? "Choose a .bin"}</span>
                <input
                  type="file"
                  accept=".bin,application/octet-stream"
                  onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
                />
              </label>

              <button
                type="submit"
                className="switch-desk__go"
                disabled={
                  busy || !usbOk || windows || (payloadKind === "hekate" && hekateState !== "ready")
                }
              >
                {busy ? "Working…" : "Do the thing!"}
              </button>
            </form>

            <h2>Result</h2>
            <textarea
              className="switch-desk__log"
              value={log}
              readOnly
              rows={12}
              spellCheck={false}
              aria-label="Launcher log"
            />
          </section>
        </div>
      </main>
    </div>
  );
}
