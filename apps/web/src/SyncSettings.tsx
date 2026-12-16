import { useState, type FormEvent } from "react";
import { Cloud, RefreshCw } from "lucide-react";
import { api, ApiError } from "./data";
import type { CloudStatus } from "./preference-sync";

export type SyncProps = {
  cloudStatus: CloudStatus;
  cloudEnabled: boolean;
  offline: boolean;
  syncNow: () => void;
  refresh: () => Promise<void>;
};

export function SyncSettings({ cloudStatus, cloudEnabled, offline, syncNow }: SyncProps) {
  const active = cloudStatus !== "local";
  const checking = cloudStatus === "checking" || cloudStatus === "pending";
  const labels = {
    saved: "Synced",
    checking: "Checking…",
    reconnect: "Reconnecting…",
    pending: "Saving…",
    failed: "Retrying",
    invalid: "Needs attention",
    local: "This device only",
  };
  return (
    <section className="settings-card">
      <div className="settings-title">
        <Cloud size={20} />
        <h2>Cloud sync</h2>
        <span
          role="status"
          className={"badge " + (cloudStatus === "saved" && !offline ? "green" : "amber")}
        >
          {offline ? "Offline" : labels[cloudStatus]}
        </span>
      </div>
      <div className="settings-body">
        <div className="setting-row">
          <div>
            <strong>{active ? "Your personal workspace" : "Sync is off"}</strong>
            <p>
              {offline
                ? "Reconnect to check your website for changes."
                : active
                  ? "Tasks, hidden work, completion marks and settings sync automatically across devices signed into this site. Offline downloads and StudentVUE sign-ins stay on each device."
                  : cloudEnabled
                    ? "Connect a valid Canvas key to sync your personal workspace. Sample data stays on this device."
                    : "Set APP_PASSWORD, DATABASE_URL and a stable APP_SECRET in your hosting settings to turn on sync. Until then, tasks and preferences stay in this browser."}
            </p>
          </div>
          {active && (
            <button className="button" disabled={offline || checking} onClick={syncNow}>
              <RefreshCw size={16} className={checking ? "spin" : ""} /> Sync now
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export function KeySettings({
  demo,
  offline,
  refresh,
}: Pick<SyncProps, "offline" | "refresh"> & { demo: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector("input")!;
    const token = input.value.trim();
    input.value = "";
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await api("canvas-key", "POST", { token });
      setMessage("Key verified and saved for all devices. Update the expiration reminder below.");
      await refresh();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn’t confirm the change. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="token-expiry-form" onSubmit={submit} autoComplete="off">
      <label htmlFor="canvas-key">{demo ? "Canvas access token" : "Replace Canvas key"}</label>
      <div>
        <input
          type="password"
          id="canvas-key"
          autoComplete="off"
          required
          maxLength={2048}
          placeholder="New Canvas access token"
          disabled={busy || offline}
        />
        <button className="button" type="submit" disabled={busy || offline}>
          {busy ? "Checking…" : "Verify and save key"}
        </button>
      </div>
      <p className="field-help">
        Your website verifies the key with Canvas, then stores it encrypted for all devices. Never
        enter your Canvas password here.
      </p>
      {message && (
        <p className="field-help" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="field-help red-text" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
