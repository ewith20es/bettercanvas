import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  CalendarDays,
  ChevronRight,
  Home as HomeIcon,
  LayoutList,
  LifeBuoy,
  Plus,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { Gradebook } from "./Gradebook";
import { PreferenceSync, type CloudStatus } from "./preference-sync";
import { withTasks, type Task } from "./tasks";
import { TokenExpiryReminder } from "./TokenExpiry";
import { SUPPORT_DISCORD_URL } from "./support";
import type { Assignment, Snapshot } from "../../../packages/domain/src";
import {
  accountKey,
  api,
  ApiError,
  clearCache,
  clearLocalData,
  defaults,
  readCache,
  readLocal,
  saveCache,
  type Preferences,
} from "./data";
import {
  Assignments,
  Calendar,
  Courses,
  Detail,
  Empty,
  fmtFull,
  Home,
  Settings,
  TaskEditor,
  type ViewProps,
} from "./views";

const navItems = [
  { icon: HomeIcon, name: "Home", path: "/" },
  { icon: LayoutList, name: "Assignments", path: "/assignments" },
  { icon: CalendarDays, name: "Calendar", path: "/calendar" },
  { icon: BookOpen, name: "Courses", path: "/courses" },
  { icon: BookOpenCheck, name: "Gradebook", path: "/gradebook" },
  { icon: SettingsIcon, name: "Settings", path: "/settings" },
];
export default function App() {
  const [data, setData] = useState<Snapshot | null>(null),
    [prefs, setPrefs] = useState<Preferences>({ ...defaults });
  const [phase, setPhase] = useState<"loading" | "ready" | "login" | "error">(
    "loading",
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [offline, setOffline] = useState(!navigator.onLine);
  const [requiresLogin, setRequiresLogin] = useState(false),
    [selected, setSelected] = useState<Assignment | null>(null),
    [now, setNow] = useState(new Date());
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>("local");
  const cloud = useRef<boolean | null>(null);
  const sync = useRef<PreferenceSync | null>(null);
  const canvasRequest = useRef<AbortController | null>(null),
    dataRef = useRef(data),
    sessionEpoch = useRef(0);
  const assignmentVisibility = useRef<{ key: string; hidden: string[] }>({
    key: "",
    hidden: [],
  });
  dataRef.current = data;
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();
  const location = useLocation();
  const [editor, setEditor] = useState<{ account: string; task?: Task } | null>(null);
  const workspace = useMemo(
    () => data && withTasks(data, prefs.tasks, prefs.zone),
    [data, prefs.tasks, prefs.zone],
  );
  const endSession = useCallback(() => {
    sessionEpoch.current++;
    canvasRequest.current?.abort();
    canvasRequest.current = null;
    setBusy(false);
    sync.current?.stop();
    sync.current = null;
    dataRef.current = null;
    cloud.current = null;
    setData(null);
    setSelected(null);
    setEditor(null);
    setPrefs({ ...defaults });
    setPhase("login");
    void clearCache().catch(() => {});
  }, []);
  const acceptData = useCallback(async (next: Snapshot) => {
    const key = accountKey(next);
    const enabled = !!cloud.current && !next.demo && next.account.id !== "unverified";
    if (sync.current?.account !== key || sync.current.enabled !== enabled) {
      sync.current?.stop();
      if (dataRef.current && accountKey(dataRef.current) !== key) {
        setSelected(null);
        setEditor(null);
        void clearCache().catch(() => setError("Unable to clear the previous offline snapshot."));
      }
      sync.current = new PreferenceSync(key, enabled, {
        change: (prefs, status) => {
          const view = assignmentVisibility.current;
          view.hidden = view.hidden.filter(id => prefs.hiddenAssignments.includes(id));
          setPrefs(prefs);
          setCloudStatus(status);
        },
        expired: endSession,
        storageError: () => setError("This browser could not save a local copy of your changes."),
      });
      setPrefs(sync.current.prefs);
      setCloudStatus(enabled ? "checking" : "local");
    }
    setData(next);
    dataRef.current = next;
    setPhase("ready");
    void sync.current.sync();
    if (sync.current.prefs.offline)
      try {
        await saveCache(next);
      } catch {
        setError(
          "Offline storage is unavailable in this browser. Your live workspace still works.",
        );
      }
  }, [endSession]);
  const refresh = useCallback(async (keyChanged = false) => {
    if (canvasRequest.current && !keyChanged) return;
    canvasRequest.current?.abort();
    const request = new AbortController();
    canvasRequest.current = request;
    const epoch = sessionEpoch.current;
    setBusy(true);
    setError("");
    try {
      const next = await api<Snapshot>("sync", "POST", {}, request.signal);
      if (epoch !== sessionEpoch.current || request.signal.aborted) return;
      await acceptData(next);
      if (!request.signal.aborted) setOffline(false);
    } catch (e) {
      if (epoch !== sessionEpoch.current || request.signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) {
        endSession();
      } else {
        setError(
          e instanceof Error
            ? e.message
            : "Refresh failed. Previous data was kept.",
        );
        if (!dataRef.current) setPhase("error");
      }
    } finally {
      if (canvasRequest.current === request) {
        canvasRequest.current = null;
        setBusy(false);
      }
    }
  }, [acceptData, endSession]);
  useEffect(() => {
    // Render can restart while this page is open, losing its verified snapshot.
    if (cloudStatus === "reconnect") void refresh();
  }, [cloudStatus, refresh]);
  const start = useCallback(async () => {
    const epoch = sessionEpoch.current;
    setError("");
    try {
      const boot = await api<{
        authenticated: boolean;
        requiresLogin: boolean;
        cloud: boolean;
      }>("bootstrap");
      if (sessionEpoch.current !== epoch) return;
      setRequiresLogin(boot.requiresLogin);
      if (!boot.authenticated) return endSession();
      cloud.current = boot.cloud;
      const snapshot = await api<Snapshot | null>("snapshot");
      if (sessionEpoch.current !== epoch) return;
      if (snapshot) await acceptData(snapshot);
      await refresh();
    } catch {
      try {
        const cached = await readCache();
        if (sessionEpoch.current !== epoch) return;
        if (cached && readLocal(accountKey(cached)).prefs.offline) {
          await acceptData(cached);
          setOffline(true);
          setError("Connection unavailable. Showing saved assignments.");
          return;
        }
      } catch {
        /* storage can be disabled */
      }
      setError(
        "The app server is unavailable. If it is waking up, try again in a moment.",
      );
      setPhase("error");
    }
  }, [acceptData, endSession, refresh]);
  useEffect(() => {
    void start();
    return () => {
      sessionEpoch.current++;
      canvasRequest.current?.abort();
      canvasRequest.current = null;
      sync.current?.stop();
      sync.current = null;
    };
  }, [start]);
  useEffect(() => {
    const update = () => setNow(new Date());
    const poll = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine || !dataRef.current) return;
      if (cloud.current === null) void start();
      else void sync.current?.sync();
    };
    const timer = setInterval(() => { update(); poll(); }, 30000);
    const syncIfStale = () => {
      update();
      if (document.visibilityState === "hidden" && sync.current?.dirty) void sync.current.sync();
      else poll();
      if (
        document.visibilityState === "visible" &&
        dataRef.current &&
        (!dataRef.current.fetchedAt ||
          Date.now() - Date.parse(dataRef.current.fetchedAt) > 300000)
      )
        void refresh();
    };
    const online = () => {
        setOffline(false);
        if (cloud.current === null) void start();
        else if (dataRef.current) {
          void sync.current?.sync();
          void refresh();
        }
      },
      off = () => setOffline(true);
    const interval = setInterval(syncIfStale, 300000);
    window.addEventListener("online", online);
    window.addEventListener("offline", off);
    window.addEventListener("focus", syncIfStale);
    document.addEventListener("visibilitychange", syncIfStale);
    return () => {
      clearInterval(timer);
      clearInterval(interval);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", off);
      window.removeEventListener("focus", syncIfStale);
      document.removeEventListener("visibilitychange", syncIfStale);
    };
  }, [refresh, start]);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        prefs.theme === "system"
          ? media.matches
            ? "dark"
            : "light"
          : prefs.theme;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [prefs.theme]);
  const updatePrefs = (patch: Partial<Preferences>) => {
    if (!data) return;
    if (patch.hiddenAssignments) {
      // Only locally hidden rows stay gray until navigation. A device pulling
      // the cloud version should immediately see the updated list.
      const deferred = assignmentVisibility.current;
      deferred.hidden = patch.hiddenAssignments.filter(id =>
        !prefs.hiddenAssignments.includes(id) || deferred.hidden.includes(id));
    }
    sync.current?.update(patch);
    if (patch.offline === false)
      void clearCache().catch(() =>
        setError("Could not clear offline data. Try clearing browser storage."),
      );
    if (patch.offline === true)
      void saveCache(data).catch(() =>
        setError("Offline storage is unavailable in this browser."),
      );
  };
  const canClear = async () => {
    const current = sync.current;
    if (!current) return false;
    if (current.enabled && current.dirty) await current.sync();
    if (current !== sync.current) return false;
    return !(current.enabled ? current.dirty : current.prefs.tasks.length) ||
      window.confirm("Some changes are only on this device. Clear them anyway?");
  };
  const logout = async () => {
    if (!await canClear()) return;
    try {
      await api("logout", "POST");
      endSession();
      await clearLocalData();
    } catch {
      setError("Sign out needs a connection. Reconnect and try again.");
    }
  };
  const clearData = async () => {
    if (!data || !await canClear()) return;
    try {
      sync.current?.stop();
      sync.current = null;
      await clearLocalData();
      setError("Device data cleared. Synced settings and tasks stay on your website.");
    } catch {
      setError("Could not clear saved data. Try your browser’s site storage settings.");
    } finally {
      if (dataRef.current === data) await acceptData(data);
    }
  };
  if (phase === "login") return <Login onSuccess={start} />;
  if (!data || !workspace)
    return (
      <div className="center-screen">
        <img src="/favicon.svg" alt="Better Canvas" width="52" />
        <h1>
          {phase === "error" ? "Let’s reconnect." : "Opening your workspace…"}
        </h1>
        <p>{error || "Getting your assignments ready."}</p>
        {phase === "error" && (
          <button className="button primary" onClick={() => void start()}>
            Try again
          </button>
        )}
      </div>
    );
  const title =
    navItems.find((n) => n.path === location.pathname)?.name ?? "Assignments";
  const selectedSync = data.sync.filter(
    (s) => !prefs.hidden.includes(s.courseId),
  );
  const incomplete =
    !!data.error || selectedSync.some((s) => !!s.error || !s.successAt);
  const stale = selectedSync.some(
    (s) => !s.successAt || now.getTime() - Date.parse(s.successAt) > 900000,
  );
  const freshness = offline
    ? "Offline"
    : incomplete
      ? "Some data unavailable"
      : stale
        ? "Update needed"
        : "Up to date";
  const visibilityKey = `${accountKey(data)}:${location.pathname}:${new URLSearchParams(location.search).get("filter") ?? "all"}`;
  if (assignmentVisibility.current.key !== visibilityKey)
    assignmentVisibility.current = {
      key: visibilityKey,
      hidden: [],
    };
  const props: ViewProps = {
    data: workspace,
    prefs,
    updatePrefs,
    now,
    open: (a) => {
      if (!a.personal) return setSelected(a);
      setEditor({ account: accountKey(data), task: prefs.tasks.find(t => t.id === a.id) });
    },
    hiddenAtEntry: prefs.hiddenAssignments.filter(id => !assignmentVisibility.current.hidden.includes(id)),
  };
  return (
    <div className={`shell${title === "Gradebook" ? " gradebook-shell" : ""}`}>
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <aside className="sidebar">
        <Link className="brand" to="/">
          <img src="/favicon.svg" alt="" />
          better<span>canvas</span>
        </Link>
        <div className="workspace-label">MY WORKSPACE</div>
        <nav aria-label="Main navigation">
          {navItems.map(({ icon: Icon, name, path }) => (
            <NavLink key={path} to={path} end aria-label={name}>
              <Icon size={20} />
              <span className="nav-label-full">{name}</span>
              <span className="nav-label-short" aria-hidden="true">
                {name === "Assignments"
                  ? "Tasks"
                  : name === "Gradebook"
                    ? "Grades"
                    : name}
              </span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-note">
          <ShieldCheck size={17} />
          <span>Your personal Canvas companion</span>
        </div>
        <TokenExpiryReminder date={prefs.canvasTokenExpiry} now={now} />
        <a
          className="sidebar-support"
          href={SUPPORT_DISCORD_URL}
          target="_blank"
          rel="noreferrer"
        >
          <LifeBuoy size={17} />
          <span>Support on Discord</span>
        </a>
        <div className="sidebar-footer">
          <span className="avatar" aria-hidden="true">
            <BookOpenCheck size={16} />
          </span>
          <div>
            <strong>{data.demo ? "Demo workspace" : "Canvas connected"}</strong>
            <small>
              {data.demo
                ? "Sample data · add your Canvas key"
                : "Read-only: courses, assignments, submissions"}
            </small>
          </div>
        </div>
      </aside>
      <main id="main-content">
        <header className="topbar">
          <span>
            <Link
              className="topbar-logo"
              to="/"
              aria-label="Better Canvas home"
            >
              <img src="/favicon.svg" alt="" width="28" height="28" />
            </Link>
            <span className="workspace-name">Workspace</span>
            <ChevronRight size={14} />
            <strong>{title}</strong>
          </span>
          <span>
            <span className={data.demo ? "demo-pill" : "connection-pill"}>
              {offline ? (
                <WifiOff size={14} />
              ) : data.demo ? null : (
                <ShieldCheck size={14} />
              )}{" "}
              {data.demo ? "Demo workspace" : freshness}
            </span>
            {/* The Gradebook page portals its disconnect button in here, so the
                control sits with the rest of the topbar while its connection
                state stays inside <Gradebook>. Empty on every other page. */}
            <div id="gb-topbar-actions" className="gb-topbar-actions" />
          </span>
        </header>
        <div className="page">
          <div className="page-heading">
            <div>
              <p className="eyebrow">
                {title === "Home"
                  ? new Intl.DateTimeFormat("en-US", {
                      timeZone: prefs.zone,
                      weekday: "long",
                      month: "long",
                      day: "numeric",
                    })
                      .format(now)
                      .toUpperCase()
                  : "YOUR WORKSPACE"}
              </p>
              <h1>{title === "Home" ? "Let’s make progress." : title}</h1>
              <p>
                {
                  (
                    {
                      Home: "Your classes. Your assignments. One clear next step.",
                      Assignments:
                        "Every assignment, with its status in plain sight.",
                      Calendar: "A little more perspective on what’s ahead.",
                      Courses: "Make room for the classes that matter.",
                      Gradebook: "Your StudentVUE grades, with a clearer view.",
                      Settings: "Make this workspace yours.",
                    } as Record<string, string>
                  )[title]
                }
              </p>
            </div>
            {title !== "Gradebook" && (
              <div className="heading-actions">
                {["Home", "Assignments", "Calendar"].includes(title) && (
                  <button className="button primary" onClick={() => setEditor({ account: accountKey(data) })}>
                    <Plus size={17} /> Add task
                  </button>
                )}
                <button
                  className="button refresh-button"
                  aria-label={
                    busy ? "Refreshing assignments" : "Refresh assignments"
                  }
                  disabled={busy || offline}
                  onClick={() => void refresh()}
                >
                  <RefreshCw size={16} className={busy ? "spin" : ""} />
                  <span>{busy ? "Refreshing" : "Refresh"}</span>
                </button>
              </div>
            )}
          </div>
          {data.demo && title !== "Gradebook" && (
            <div className="demo-banner">
              <span>
                Sample assignments · This is a preview of your workspace.
              </span>
              <Link to="/settings">
                Connect Canvas <ArrowRight size={14} />
              </Link>
            </div>
          )}
          {title !== "Gradebook" &&
            (offline || incomplete || stale || error) && (
              <div role="status" className="notice">
                <AlertCircle size={18} />
                <div>
                  {error ||
                    data.error ||
                    (offline
                      ? "Offline — showing saved assignments."
                      : incomplete
                        ? "Some courses could not update. Previous data is still shown."
                        : "These assignments have not been checked in more than 15 minutes.")}{" "}
                  <Link to="/settings">View connection details</Link>
                </div>
              </div>
            )}
          {!offline && (cloudStatus === "failed" || cloudStatus === "invalid") && (
            <div role="status" className="notice">
              <AlertCircle size={18} />
              <div>{cloudStatus === "failed"
                ? "Couldn’t sync your workspace. We’ll retry automatically."
                : "Your website couldn’t accept these changes. Keep this device’s data and check your workspace size and database settings."}{" "}
                <button className="text-button" onClick={() => void sync.current?.sync(true)}>Retry</button>
              </div>
            </div>
          )}
          {needRefresh && (
            <div className="notice">
              An app update is ready.{" "}
              <button
                className="text-button"
                onClick={() => void updateServiceWorker(true)}
              >
                Update now
              </button>
            </div>
          )}
          <Routes>
            <Route
              path="/"
              element={
                <Home {...props} incomplete={incomplete || stale || offline} />
              }
            />
            <Route path="/assignments" element={<Assignments {...props} />} />
            <Route path="/calendar" element={<Calendar {...props} />} />
            <Route path="/courses" element={<Courses {...props} />} />
            <Route
              path="/gradebook"
              element={<Gradebook key={accountKey(data)} prefs={prefs} updatePrefs={updatePrefs} canvas={data}
                canvasStatus={offline || error || data.error || data.sync.some(s => !!s.error || !s.successAt ||
                  now.getTime() - Date.parse(s.successAt) > 900000) ? "Canvas data may be incomplete or out of date." : ""}
                refreshCanvas={refresh} />}
            />
            <Route
              path="/settings"
              element={
                <Settings
                  {...props}
                  logout={requiresLogin ? logout : undefined}
                  clearData={clearData}
                  cloudStatus={cloudStatus}
                  cloudEnabled={!!cloud.current}
                  offline={offline}
                  syncNow={() => void sync.current?.sync(true)}
                  refresh={() => refresh(true)}
                />
              }
            />
            <Route
              path="*"
              element={
                <Empty
                  title="That page isn’t here."
                  text="Your workspace is one click away."
                  action={
                    <Link to="/" className="button">
                      Go home
                    </Link>
                  }
                />
              }
            />
          </Routes>
          {title !== "Gradebook" && (
            <footer className="page-footer">
              <span>
                {data.demo
                  ? "Demo data"
                  : `Checked ${data.fetchedAt ? fmtFull(data.fetchedAt, prefs.zone) : "not yet"}`}{" "}
                · {prefs.zone.replaceAll("_", " ")}
              </span>
              <a href={data.account.origin} target="_blank" rel="noreferrer">
                Open Canvas ↗
              </a>
            </footer>
          )}
        </div>
      </main>
      {editor && editor.account === accountKey(data) && (
        <TaskEditor {...props} task={editor.task} close={() => setEditor(null)}
          localOnly={cloudStatus === "local" && !offline} />
      )}
      {selected && (
        <Detail
          a={
            data.assignments.find(
              (a) => a.id === selected.id && a.courseId === selected.courseId,
            ) ?? selected
          }
          {...props}
          close={() => setSelected(null)}
        />
      )}
    </div>
  );
}
function Login({ onSuccess }: { onSuccess: () => Promise<void> }) {
  const [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("login", "POST", { password });
      setPassword("");
      await onSuccess();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to sign in.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login-screen">
      <div className="login-card">
        <img src="/favicon.svg" alt="" width="48" />
        <p className="eyebrow">BETTER CANVAS</p>
        <h1>Your workspace awaits.</h1>
        <p>Sign in with your app passphrase to see your assignments.</p>
        <form onSubmit={submit}>
          <label htmlFor="password">App passphrase</label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p className="field-help">
            Use the separate passphrase you set for this app.
          </p>
          {error && (
            <p className="red-text" role="alert">
              {error}
            </p>
          )}
          <button className="button primary" disabled={busy}>
            {busy ? "Signing in…" : "Open my workspace"}
            <ArrowRight size={16} />
          </button>
        </form>
        <small>Your Canvas password is never needed here.</small>
      </div>
    </div>
  );
}
