import React, { useCallback, useEffect, useRef, useState } from "react";
import type { App as McpApp, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import {
  Clapperboard,
  Film,
  KeyRound,
  Maximize2,
  Minimize2,
  Mic,
  Music,
  RefreshCw,
  Send,
  Smartphone,
  Sparkles,
  Users,
  Activity,
  Pin,
  Wand2,
  Download,
  Captions,
  Scissors,
  Sun,
  Moon,
} from "lucide-react";
import { estimateSceneCredits, TECHNIQUES, type Technique } from "../shared/techniques.js";
import type { StudioSnapshot, TimelineEdl } from "../shared/types.js";
import { useFullscreen } from "./hooks/useFullscreen.js";

type TabId = "storyboard" | "timeline" | "reframe" | "cast" | "voice" | "queue";

interface ActionBridge {
  callTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  canMessage: boolean;
  canUpdateContext: boolean;
  sendMessage?: (text: string) => Promise<void>;
  updateContext?: (text: string, project: string) => Promise<void>;
}

const VOICE_OPTIONS = [
  "Sulafat", "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus",
  "Aoede", "Callirrhoe", "Enceladus", "Iapetus", "Umbriel", "Algieba",
  "Despina", "Erinome", "Algenib", "Gacrux",
];

const EMPTY_SNAPSHOT: StudioSnapshot = {
  project: "default",
  projects: ["default"],
  session: {
    cdp_connected: false,
    signed_in: false,
    gemini_api_configured: false,
    ffmpeg_available: false,
    whisper_available: false,
    standalone_url: "",
  },
  jobs: [],
  cast: [],
  edl: {
    project: "default",
    output_name: "default-final.mp4",
    fps: 24,
    width: 1920,
    height: 1080,
    loudness_lufs: -14,
    duck_music: true,
    music_volume: 0.25,
    music_curve: [],
    clips: [],
    voice_lines: [],
    updated_at: new Date().toISOString(),
  },
  ledger_summary: { total_credits_spent: 0, recent: [] },
};

function StudioWorkspace({
  app,
  bridge,
  hostContext,
  initialSnapshot,
  initialProject,
  initialTab,
  partialScenes,
  standalone,
}: {
  app: McpApp | null;
  bridge: ActionBridge;
  hostContext?: McpUiHostContext;
  initialSnapshot?: StudioSnapshot;
  initialProject?: string;
  initialTab?: TabId;
  partialScenes?: { prompt?: string; type?: string; duration?: number }[];
  standalone: boolean;
}) {
  const [snapshot, setSnapshot] = useState<StudioSnapshot>(initialSnapshot ?? EMPTY_SNAPSHOT);
  const [tab, setTab] = useState<TabId>(initialTab ?? "storyboard");
  const [themePref, setThemePref] = useState<"auto" | "light" | "dark">("auto");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState("");

  // Storyboard draft state
  const [prompt, setPrompt] = useState("");
  const [sceneType, setSceneType] = useState<"video" | "image">("image");
  const [engine, setEngine] = useState<"flow-cdp" | "gemini-cloud">("flow-cdp");
  const [modelOverride, setModelOverride] = useState("");
  const [aspect, setAspect] = useState<"16:9" | "9:16" | "1:1" | "4:3" | "3:4">("9:16");
  const [resolution, setResolution] = useState<"360p" | "720p" | "1080p" | "4k">("720p");
  const [duration, setDuration] = useState(8);
  const [technique, setTechnique] = useState("");
  const [selectedCast, setSelectedCast] = useState<string[]>([]);
  const [firstFrame, setFirstFrame] = useState("");
  const [lastFrame, setLastFrame] = useState("");
  const [refImagesText, setRefImagesText] = useState("");
  const [onScreenText, setOnScreenText] = useState(false);

  // Edit / Extend Video state
  const [editTask, setEditTask] = useState<"edit" | "extend">("edit");
  const [editSourceVideo, setEditSourceVideo] = useState("");
  const [editInteractionId, setEditInteractionId] = useState("");
  const [editPrompt, setEditPrompt] = useState("");
  const [editDuration, setEditDuration] = useState(6);

  // Timeline NLE state
  const [edlDraft, setEdlDraft] = useState<TimelineEdl>(snapshot.edl);
  const [newClipFile, setNewClipFile] = useState("");
  const [newVoiceFile, setNewVoiceFile] = useState("");
  const [newVoiceAt, setNewVoiceAt] = useState(0);

  // Reframe state
  const [reframeInput, setReframeInput] = useState("");
  const [reframeMode, setReframeMode] = useState<"subject_track" | "blurred_backdrop" | "center_crop">("subject_track");

  // Cast state
  const [castName, setCastName] = useState("");
  const [castLook, setCastLook] = useState("");
  const [castVoice, setCastVoice] = useState("Sulafat");

  // Voice, Music, Captions & Key state
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [ttsText, setTtsText] = useState("");
  const [ttsVoice, setTtsVoice] = useState("Sulafat");
  const [ttsStyle, setTtsStyle] = useState("");
  const [musicPrompt, setMusicPrompt] = useState("");
  const [musicMode, setMusicMode] = useState<"clip_30s" | "full_song">("clip_30s");
  const [musicAttachEdl, setMusicAttachEdl] = useState(true);
  const [capInput, setCapInput] = useState("");
  const [capStyle, setCapStyle] = useState<"bold_pop" | "highlight_box" | "clean_cinema" | "lower_band" | "srt_only">("bold_pop");
  const [capLetters, setCapLetters] = useState<"capitals" | "as_said" | "lowercase">("capitals");
  const [capText, setCapText] = useState("");

  // Queue & Flow Assets state
  const [flowAssets, setFlowAssets] = useState<{ id: string; title: string; kind: string }[]>([]);
  const [approval, setApproval] = useState<{ draft: string; digest?: string; key: string }>();

  const refreshVersion = useRef(0);
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialSnapshot) {
      refreshVersion.current++;
      setError(null);
      setBusy(false);
      setSnapshot(initialSnapshot);
      setEdlDraft(initialSnapshot.edl);
    }
  }, [initialSnapshot]);

  const fullscreen = useFullscreen({
    app,
    project: snapshot.project,
    activeTab: tab,
    fallbackUrl: snapshot.session.standalone_url,
    hostDisplayMode: hostContext?.displayMode,
    availableDisplayModes: hostContext?.availableDisplayModes,
  });

  const refresh = useCallback(
    async (projectOverride?: string) => {
      const version = ++refreshVersion.current;
      setBusy(true);
      setError(null);
      try {
        const res = await bridge.callTool("app_studio_refresh", {
          project: projectOverride ?? snapshot.project,
        });
        if (version === refreshVersion.current && res.snapshot) {
          const next = res.snapshot as StudioSnapshot;
          setSnapshot(next);
          setEdlDraft(next.edl);
        }
      } catch (err) {
        if (version === refreshVersion.current) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (version === refreshVersion.current) setBusy(false);
      }
    },
    [bridge, snapshot.project],
  );

  useEffect(() => {
    if (!initialSnapshot && (app || standalone)) {
      void refresh(initialProject);
    }
  }, [app, initialSnapshot, initialProject, standalone]);

  const estCredits = estimateSceneCredits({
    type: sceneType,
    engine,
    model: modelOverride || undefined,
    duration,
    resolution,
  });

  const parsedRefs = refImagesText
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const draft = JSON.stringify([
    snapshot.project, prompt, sceneType, engine, modelOverride, aspect,
    resolution, duration, technique, selectedCast, firstFrame, lastFrame, parsedRefs, onScreenText,
  ]);
  const pending = approval?.draft === draft ? approval : undefined;

  const handleQueueShot = async () => {
    if (!prompt.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const key = pending?.key ?? crypto.randomUUID();
      if (engine === "gemini-cloud" && !pending) {
        setApproval({ draft, key });
        return;
      }
      const res = await bridge.callTool("flow_generate", {
        project: snapshot.project,
        scenes: [
          {
            prompt: prompt.trim(),
            type: sceneType,
            engine,
            model: modelOverride || undefined,
            aspect_ratio: aspect,
            duration: sceneType === "video" ? duration : undefined,
            resolution: sceneType === "video" ? resolution : undefined,
            technique: technique || undefined,
            character_names: selectedCast.length ? selectedCast : undefined,
            first_frame: firstFrame.trim() || undefined,
            last_frame: lastFrame.trim() || undefined,
            reference_images: parsedRefs.length ? parsedRefs : undefined,
            on_screen_text: onScreenText || undefined,
            max_credits: Math.max(25, estCredits),
          },
        ],
        idempotency_key: key,
        confirmation_digest: pending?.digest,
      });
      if (res.needs_confirmation && typeof res.confirmation_digest === "string") {
        setApproval({ draft, key, digest: res.confirmation_digest });
        return;
      }
      if (!res.job) throw new Error("Missing job receipt. Check the queue before retrying.");
      setApproval(undefined);
      setNotice(`Queued shot on ${engine}.`);
      setPrompt("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePolishPrompt = async () => {
    if (!prompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callTool("flow_polish_prompt", {
        draft: prompt.trim(),
        type: sceneType,
        technique: technique || undefined,
        duration: sceneType === "video" ? duration : undefined,
        character_name: selectedCast[0] || undefined,
      });
      if (typeof res.polished === "string") {
        setPrompt(res.polished);
        setNotice("Prompt polished by AI Film Director.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEditExtendVideo = async () => {
    if (!editPrompt.trim() || (!editSourceVideo.trim() && !editInteractionId.trim())) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callTool("flow_edit_video", {
        project: snapshot.project,
        task: editTask,
        prompt: editPrompt.trim(),
        source_video: editSourceVideo.trim() || undefined,
        previous_interaction_id: editInteractionId.trim() || undefined,
        duration: editTask === "extend" ? editDuration : undefined,
      });
      const r = res.result as { output_path?: string; interaction_id?: string } | undefined;
      if (r?.interaction_id) setEditInteractionId(r.interaction_id);
      if (r?.output_path) setEditSourceVideo(r.output_path);
      setNotice(r?.output_path ? `Video ${editTask} saved -> ${r.output_path}` : `Video ${editTask} complete.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdl = async (nextEdl: TimelineEdl) => {
    setEdlDraft(nextEdl);
    setBusy(true);
    setError(null);
    try {
      await bridge.callTool("app_save_edl", { edl: nextEdl });
      setNotice("Timeline EDL saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImportCompletedClips = () => {
    const existingFiles = new Set(edlDraft.clips.map((c) => c.file));
    const discovered: TimelineEdl["clips"] = [];
    for (const j of [...snapshot.jobs].reverse()) {
      const outs = (j.result?.outputs as { index?: number; output_path?: string }[] | undefined) ?? [];
      for (const o of outs) {
        if (o.output_path && /\.mp4$/i.test(o.output_path) && !existingFiles.has(o.output_path)) {
          existingFiles.add(o.output_path);
          discovered.push({
            id: `clip-${Date.now()}-${discovered.length}`,
            label: `Scene ${o.index ?? discovered.length + 1}`,
            file: o.output_path,
            start_trim: 0,
            duration: 8,
            volume: 1,
          });
        }
      }
    }
    if (!discovered.length) {
      setNotice("No new completed MP4 clips found in this project.");
      return;
    }
    void handleSaveEdl({ ...edlDraft, clips: [...edlDraft.clips, ...discovered] });
  };

  const handleRenderTimeline = async () => {
    setBusy(true);
    setError(null);
    try {
      await bridge.callTool("app_save_edl", { edl: edlDraft });
      const res = await bridge.callTool("flow_timeline_render", { project: snapshot.project });
      const out = (res.result as { output_path?: string } | undefined)?.output_path;
      setNotice(out ? `Rendered final film -> ${out}` : "Timeline rendered.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReframe = async () => {
    if (!reframeInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callTool("flow_reframe_vertical", {
        input: reframeInput.trim(),
        mode: reframeMode,
      });
      const out = (res.result as { output_path?: string } | undefined)?.output_path;
      setNotice(out ? `9:16 Vertical Reel saved -> ${out}` : "Reframing complete.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCast = async () => {
    if (!castName.trim() || !castLook.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await bridge.callTool("flow_cast_upsert", {
        name: castName.trim(),
        look: castLook.trim(),
        voice: castVoice,
        project: snapshot.project,
      });
      setCastName("");
      setCastLook("");
      setNotice("Character saved to Cross-Project Cast Vault.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveKey = async () => {
    if (!apiKeyInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callTool("app_save_gemini_key", { api_key: apiKeyInput.trim() });
      setApiKeyInput("");
      setNotice(`Verified & saved Gemini API key ending in ${String(res.ending ?? "****")}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleNarrate = async () => {
    if (!ttsText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callTool("flow_narrate", {
        project: snapshot.project,
        text: ttsText.trim(),
        voice: ttsVoice,
        style: ttsStyle.trim() || undefined,
      });
      const out = String(res.output_path ?? "");
      if (out) setNewVoiceFile(out);
      setNotice(out ? `Recorded narration -> ${out}` : "Narration recorded.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleScoreMusic = async () => {
    if (!musicPrompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callTool("flow_score_music", {
        project: snapshot.project,
        prompt: musicPrompt.trim(),
        mode: musicMode,
        attach_to_edl: musicAttachEdl,
      });
      const r = (res.result as { output_path?: string } | undefined) ?? (res as { output_path?: string });
      setNotice(r.output_path ? `Lyria score saved -> ${r.output_path}` : "Score generated.");
      if (musicAttachEdl) await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCaptions = async () => {
    if (!capInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callTool("flow_captions", {
        input: capInput.trim(),
        style: capStyle,
        letters: capLetters,
        text: capText.trim() || undefined,
      });
      const r = res.result as { output_path?: string; srt_path?: string } | undefined;
      setNotice(r?.output_path ? `Captions saved -> ${r.output_path}` : "Captions generated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleLoadAssets = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callTool("flow_assets", { limit: 40 });
      setFlowAssets((res.assets as { id: string; title: string; kind: string }[] | undefined) ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const safePad = hostContext?.safeAreaInsets
    ? {
        paddingTop: hostContext.safeAreaInsets.top,
        paddingRight: hostContext.safeAreaInsets.right,
        paddingBottom: hostContext.safeAreaInsets.bottom,
        paddingLeft: hostContext.safeAreaInsets.left,
      }
    : undefined;

  const resolvedTheme: "light" | "dark" =
    themePref !== "auto"
      ? themePref
      : hostContext?.theme === "light" || hostContext?.theme === "dark"
        ? hostContext.theme
        : typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark";

  return (
    <div
      className={`studio-shell ${fullscreen.isFullscreen ? "fullscreen" : ""}`}
      data-theme={resolvedTheme}
      style={safePad}
    >
      <header className="studio-header">
        <div className="brand">
          <Clapperboard size={18} />
          <span>G-Flow Pro Studio</span>
          <span className="badge">{snapshot.project}</span>
          <select
            aria-label="Switch Project"
            className="compact-input"
            value={snapshot.project}
            onChange={(e) => void refresh(e.target.value)}
          >
            {snapshot.projects.map((p) => (
              <option key={p} value={p}>Project: {p}</option>
            ))}
          </select>
          <input
            aria-label="New Project Name"
            className="compact-input"
            placeholder="New project..."
            value={newProjectName}
            onChange={(e) => setNewProjectName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newProjectName.trim()) {
                const p = newProjectName.trim();
                setNewProjectName("");
                void refresh(p);
              }
            }}
          />
          {standalone && <span className="badge ok">Standalone</span>}
        </div>
        <div className="header-actions">
          <span className={`badge ${snapshot.session.signed_in ? "ok" : "warn"}`}>
            Flow: {snapshot.session.signed_in ? `${snapshot.session.credits_left ?? "?"} cr` : "Offline"}
          </span>
          <span className={`badge ${snapshot.session.gemini_api_configured ? "ok" : ""}`}>
            Gemini Cloud: {snapshot.session.gemini_api_configured ? "Ready" : "Key Needed"}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setThemePref(resolvedTheme === "dark" ? "light" : "dark")}
            aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {resolvedTheme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void refresh()}
            disabled={busy}
            aria-label="Refresh Studio"
            title="Refresh Studio"
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={fullscreen.toggleFullscreen}
            aria-label={!app || fullscreen.canUseHostFullscreen ? "Toggle fullscreen" : "Open fullscreen in browser"}
            title={!app || fullscreen.canUseHostFullscreen ? "Toggle fullscreen" : "Open fullscreen in browser"}
          >
            {fullscreen.isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </header>

      <nav className="tabs" role="tablist" aria-label="G-Flow Pro Workspaces">
        {(
          [
            ["storyboard", "Storyboard", Sparkles],
            ["timeline", "Timeline NLE", Film],
            ["reframe", "9:16 Reframer", Smartphone],
            ["cast", "Cast Vault", Users],
            ["voice", "Voice & Keys", Mic],
            ["queue", "Queue & Ledger", Activity],
          ] as [TabId, string, React.ComponentType<{ size?: number }>][]
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`tab-btn ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            <Icon size={14} />
            {label}
          </button>
        ))}
      </nav>

      <main className="studio-body">
        {partialScenes && partialScenes.length > 0 && (
          <div className="banner streaming">
            <span>
              <strong>Streaming Storyboard:</strong> Receiving {partialScenes.length} scene(s) live from model...
            </span>
          </div>
        )}

        {fullscreen.copyableUrl && (
          <div className="banner">
            <span>
              Open full-size Studio in browser: <span className="mono">{fullscreen.copyableUrl}</span>
            </span>
            <button type="button" className="btn" onClick={fullscreen.dismissCopyableUrl}>
              Dismiss
            </button>
          </div>
        )}

        {(error || fullscreen.error) && (
          <div className="banner error" role="alert">
            <span>{error ?? fullscreen.error}</span>
          </div>
        )}

        {notice && (
          <div className="banner">
            <span>{notice}</span>
          </div>
        )}

        {tab === "storyboard" && (
          <>
            <section className="card">
              <h3>
                <span>Dual-Engine Shot Composer</span>
                <span className="badge">Est. {estCredits} Flow credits</span>
              </h3>
              <div className="grid-3">
                <label className="field">
                  Engine
                  <select value={engine} onChange={(e) => setEngine(e.target.value as "flow-cdp" | "gemini-cloud")}>
                    <option value="flow-cdp">Flow CDP (Subscription Credits)</option>
                    <option value="gemini-cloud">Gemini Cloud API (Omni 1.2 / Nano Banana 2.1)</option>
                  </select>
                </label>
                <label className="field">
                  Media Type
                  <select value={sceneType} onChange={(e) => setSceneType(e.target.value as "video" | "image")}>
                    <option value="image">Keyframe Still (0 Flow cr)</option>
                    <option value="video">Video Shot</option>
                  </select>
                </label>
                <label className="field">
                  Aspect Ratio
                  <select
                    value={aspect}
                    onChange={(e) => setAspect(e.target.value as "16:9" | "9:16" | "1:1" | "4:3" | "3:4")}
                  >
                    <option value="9:16">9:16 Vertical</option>
                    <option value="16:9">16:9 Widescreen</option>
                    {sceneType === "image" && (
                      <>
                        <option value="1:1">1:1 Square</option>
                        <option value="4:3">4:3 Classic</option>
                        <option value="3:4">3:4 Portrait</option>
                      </>
                    )}
                  </select>
                </label>
              </div>
              <div className="grid-3">
                <label className="field">
                  Model
                  <select value={modelOverride} onChange={(e) => setModelOverride(e.target.value)}>
                    <option value="">Default ({sceneType === "video" ? "Omni 1.2 Flash" : "Nano Banana 2.1"})</option>
                    {sceneType === "video" ? (
                      <>
                        <option value="gemini-omni-1.2-flash">Omni 1.2 Flash (3–15s)</option>
                        <option value="Veo 3.1 - Lite">Veo 3.1 - Lite (8s)</option>
                      </>
                    ) : (
                      <>
                        <option value="gemini-nano-banana-2.1">Nano Banana 2.1</option>
                        <option value="gemini-3-pro-image">Nano Banana Pro (4K / Thinking)</option>
                        <option value="gemini-3.1-flash-lite-image">Nano Banana 2 Lite</option>
                      </>
                    )}
                  </select>
                </label>
                {sceneType === "video" && (
                  <>
                    <label className="field">
                      Resolution
                      <select value={resolution} onChange={(e) => setResolution(e.target.value as "360p" | "720p" | "1080p" | "4k")}>
                        <option value="360p">360p Draft</option>
                        <option value="720p">720p Standard</option>
                        <option value="1080p">1080p HD</option>
                        <option value="4k">4K Ultra</option>
                      </select>
                    </label>
                    <label className="field">
                      Duration ({duration}s)
                      <input
                        type="range"
                        min={3}
                        max={15}
                        value={duration}
                        onChange={(e) => setDuration(Number(e.target.value))}
                      />
                    </label>
                  </>
                )}
              </div>
              <div className="grid-2">
                <label className="field">
                  Film Technique Preset
                  <select value={technique} onChange={(e) => setTechnique(e.target.value)}>
                    <option value="">None (Custom camera)</option>
                    {TECHNIQUES.map((t: Technique) => (
                      <option key={t.id} value={t.id}>
                        [{t.category}] {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  On-Screen Text
                  <select value={onScreenText ? "yes" : "no"} onChange={(e) => setOnScreenText(e.target.value === "yes")}>
                    <option value="no">Block AI subtitles/text (Recommended)</option>
                    <option value="yes">Allow on-screen text/titles</option>
                  </select>
                </label>
              </div>

              {snapshot.cast.length > 0 && (
                <div className="subcard">
                  <span className="muted">Cast Vault Continuity (auto-injects character bible & portrait):</span>
                  <div className="row">
                    {snapshot.cast.map((c) => {
                      const active = selectedCast.includes(c.name);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className={`chip ${active ? "active" : ""}`}
                          onClick={() =>
                            setSelectedCast((cur) =>
                              cur.includes(c.name) ? cur.filter((x) => x !== c.name) : [...cur, c.name],
                            )
                          }
                        >
                          {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {engine === "gemini-cloud" && (
                <div className="subcard">
                  <span className="muted">Frames & Ingredients (Omni 1.2 Flash / Nano Banana 2.1, up to 6 images):</span>
                  <div className="grid-3">
                    <label className="field">
                      First Frame (PNG/JPG/MP4)
                      <input placeholder="Optional local path..." value={firstFrame} onChange={(e) => setFirstFrame(e.target.value)} />
                    </label>
                    <label className="field">
                      Last Frame (PNG/JPG/MP4)
                      <input placeholder="Optional local path..." value={lastFrame} onChange={(e) => setLastFrame(e.target.value)} />
                    </label>
                    <label className="field">
                      Ingredients (comma-separated)
                      <input placeholder="Optional ref paths..." value={refImagesText} onChange={(e) => setRefImagesText(e.target.value)} />
                    </label>
                  </div>
                </div>
              )}

              <label className="field">
                Shot Prompt
                <textarea
                  placeholder="Subject & action -> shot size & camera move -> location -> visual style -> lighting -> sound/dialogue"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
              </label>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !prompt.trim()}
                  onClick={() => void handleQueueShot()}
                >
                  <Sparkles size={14} /> {pending
                    ? engine === "gemini-cloud" ? "Confirm billed Gemini request" : `Confirm ${estCredits} Flow credits`
                    : "Queue Shot"}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !prompt.trim() || !snapshot.session.gemini_api_configured}
                  onClick={() => void handlePolishPrompt()}
                >
                  <Wand2 size={14} /> Polish Prompt
                </button>
                {bridge.canUpdateContext && bridge.updateContext && (
                  <button
                    type="button"
                    className="btn"
                    disabled={!prompt.trim()}
                    onClick={() =>
                      void bridge.updateContext!(
                        `Active G-Flow draft (${snapshot.project}, ${engine}, ${sceneType}, ${aspect}): ${prompt}`,
                        snapshot.project,
                      ).then(() => setNotice("Pinned draft shot to your next chat message.")).catch(err => setError(String(err)))
                    }
                  >
                    <Pin size={14} /> Pin to Chat Context
                  </button>
                )}
                {bridge.canMessage && bridge.sendMessage && (
                  <button
                    type="button"
                    className="btn"
                    disabled={!prompt.trim()}
                    onClick={() =>
                      void bridge.sendMessage!(
                        `Polish this ${sceneType} prompt for project "${snapshot.project}" using flow_polish_prompt: ${prompt}`,
                      ).catch(err => setError(String(err)))
                    }
                  >
                    <Send size={14} /> Ask AI Director
                  </button>
                )}
              </div>
            </section>

            <section className="card">
              <h3>
                <span>Conversational Video Edit & Extend (Omni 1.2 Flash)</span>
                <span className="badge">+3–10s · Max 30s</span>
              </h3>
              <div className="grid-3">
                <label className="field">
                  Mode
                  <select value={editTask} onChange={(e) => setEditTask(e.target.value as "edit" | "extend")}>
                    <option value="edit">Edit Existing Clip</option>
                    <option value="extend">Extend Clip (+3–10s)</option>
                  </select>
                </label>
                <label className="field">
                  Source MP4 Path
                  <input placeholder="Local MP4 path (<=15s)..." value={editSourceVideo} onChange={(e) => setEditSourceVideo(e.target.value)} />
                </label>
                <label className="field">
                  Or Interaction ID
                  <input placeholder="v1_... (zero-upload)" value={editInteractionId} onChange={(e) => setEditInteractionId(e.target.value)} />
                </label>
              </div>
              {editTask === "extend" && (
                <label className="field">
                  Extension Length ({editDuration}s)
                  <input type="range" min={3} max={10} value={editDuration} onChange={(e) => setEditDuration(Number(e.target.value))} />
                </label>
              )}
              <label className="field">
                Edit / Extension Instruction
                <input placeholder="e.g. Make the sky stormier or continue the camera pan onto the rooftop..." value={editPrompt} onChange={(e) => setEditPrompt(e.target.value)} />
              </label>
              <div className="row">
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !editPrompt.trim() || (!editSourceVideo.trim() && !editInteractionId.trim())}
                  onClick={() => void handleEditExtendVideo()}
                >
                  <Scissors size={14} /> Run Video {editTask === "extend" ? "Extension" : "Edit"}
                </button>
              </div>
            </section>
          </>
        )}

        {tab === "timeline" && (
          <section className="card">
            <h3>
              <span>Multi-Track Timeline NLE ({edlDraft.clips.length} clips · {edlDraft.voice_lines.length} voice)</span>
              <span className="badge">{edlDraft.loudness_lufs} LUFS</span>
            </h3>
            <div className="grid-3">
              <label className="field">
                Output Filename
                <input
                  value={edlDraft.output_name}
                  onChange={(e) => setEdlDraft({ ...edlDraft, output_name: e.target.value })}
                />
              </label>
              <label className="field">
                Target Loudness ({edlDraft.loudness_lufs} LUFS)
                <input
                  type="range"
                  min={-24}
                  max={-12}
                  value={edlDraft.loudness_lufs}
                  onChange={(e) => setEdlDraft({ ...edlDraft, loudness_lufs: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                Music Auto-Ducking
                <select
                  value={edlDraft.duck_music ? "yes" : "no"}
                  onChange={(e) => setEdlDraft({ ...edlDraft, duck_music: e.target.value === "yes" })}
                >
                  <option value="yes">Enabled (Sidechain Duck)</option>
                  <option value="no">Disabled</option>
                </select>
              </label>
            </div>
            <div className="grid-2">
              <label className="field">
                Music Bed File (MP3/WAV/M4A)
                <input
                  placeholder="Optional local music path..."
                  value={edlDraft.music_file ?? ""}
                  onChange={(e) => setEdlDraft({ ...edlDraft, music_file: e.target.value || undefined })}
                />
              </label>
              <label className="field">
                Music Volume ({Math.round((edlDraft.music_volume ?? 0.25) * 100)}%)
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={edlDraft.music_volume}
                  onChange={(e) => setEdlDraft({ ...edlDraft, music_volume: Number(e.target.value) })}
                />
              </label>
            </div>
            <div className="row">
              <input
                style={{ flex: 1 }}
                placeholder="Absolute path to MP4 clip to append to timeline..."
                value={newClipFile}
                onChange={(e) => setNewClipFile(e.target.value)}
              />
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  if (!newClipFile.trim()) return;
                  const next: TimelineEdl = {
                    ...edlDraft,
                    clips: [
                      ...edlDraft.clips,
                      {
                        id: `clip-${Date.now()}`,
                        label: `Clip ${edlDraft.clips.length + 1}`,
                        file: newClipFile.trim(),
                        start_trim: 0,
                        duration: 8,
                        volume: 1,
                      },
                    ],
                  };
                  setNewClipFile("");
                  void handleSaveEdl(next);
                }}
              >
                Add Clip
              </button>
              <button type="button" className="btn" disabled={busy} onClick={handleImportCompletedClips}>
                Import Completed Clips
              </button>
            </div>
            {edlDraft.clips.map((c, idx) => (
              <div key={c.id} className="banner" style={{ flexWrap: "wrap" }}>
                <span className="mono">
                  #{idx + 1} {c.label}: {c.file}
                </span>
                <div className="row">
                  <label className="field" style={{ width: 70 }}>
                    Start
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      className="compact-input"
                      value={c.start_trim}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        setEdlDraft({
                          ...edlDraft,
                          clips: edlDraft.clips.map((x) => (x.id === c.id ? { ...x, start_trim: val } : x)),
                        });
                      }}
                    />
                  </label>
                  <label className="field" style={{ width: 70 }}>
                    End
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      className="compact-input"
                      placeholder="auto"
                      value={c.end_trim ?? ""}
                      onChange={(e) => {
                        const val = e.target.value === "" ? undefined : Math.max(0, Number(e.target.value));
                        setEdlDraft({
                          ...edlDraft,
                          clips: edlDraft.clips.map((x) => (x.id === c.id ? { ...x, end_trim: val } : x)),
                        });
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || idx === 0}
                    onClick={() => {
                      const arr = [...edlDraft.clips];
                      [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
                      void handleSaveEdl({ ...edlDraft, clips: arr });
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || idx === edlDraft.clips.length - 1}
                    onClick={() => {
                      const arr = [...edlDraft.clips];
                      [arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]];
                      void handleSaveEdl({ ...edlDraft, clips: arr });
                    }}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void handleSaveEdl({
                        ...edlDraft,
                        clips: edlDraft.clips.filter((x) => x.id !== c.id),
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}

            <div className="subcard">
              <span className="muted">Voiceover Track (auto-ducks music bed):</span>
              <div className="row">
                <input
                  style={{ flex: 1 }}
                  placeholder="Absolute path to narration (.m4a/.wav)..."
                  value={newVoiceFile}
                  onChange={(e) => setNewVoiceFile(e.target.value)}
                />
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  className="compact-input"
                  value={newVoiceAt}
                  onChange={(e) => setNewVoiceAt(Math.max(0, Number(e.target.value) || 0))}
                  title="Start time (seconds)"
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !newVoiceFile.trim()}
                  onClick={() => {
                    const next: TimelineEdl = {
                      ...edlDraft,
                      voice_lines: [
                        ...edlDraft.voice_lines,
                        {
                          id: `vl-${Date.now()}`,
                          label: `Voice ${edlDraft.voice_lines.length + 1}`,
                          file: newVoiceFile.trim(),
                          at: newVoiceAt,
                          volume: 1,
                        },
                      ],
                    };
                    setNewVoiceFile("");
                    void handleSaveEdl(next);
                  }}
                >
                  Add Voice
                </button>
              </div>
              {edlDraft.voice_lines.map((vl) => (
                <div key={vl.id} className="banner">
                  <span className="mono">@{vl.at}s · {vl.file}</span>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void handleSaveEdl({
                        ...edlDraft,
                        voice_lines: edlDraft.voice_lines.filter((x) => x.id !== vl.id),
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            <div className="row">
              <button type="button" className="btn" disabled={busy} onClick={() => void handleSaveEdl(edlDraft)}>
                Save EDL
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || edlDraft.clips.length === 0}
                onClick={() => void handleRenderTimeline()}
              >
                <Film size={14} /> Render Final MP4
              </button>
            </div>
          </section>
        )}

        {tab === "reframe" && (
          <section className="card">
            <h3>
              <span>Smart 16:9 → 9:16 Vertical Reframer</span>
              <span className="badge ok">0 Credits · 100% Local FFmpeg</span>
            </h3>
            <label className="field">
              Source 16:9 Video Path
              <input
                placeholder="C:\Users\...\final-cut.mp4"
                value={reframeInput}
                onChange={(e) => setReframeInput(e.target.value)}
              />
            </label>
            <label className="field">
              Reframing Mode
              <select
                value={reframeMode}
                onChange={(e) =>
                  setReframeMode(e.target.value as "subject_track" | "blurred_backdrop" | "center_crop")
                }
              >
                <option value="subject_track">AI Subject Follow (Smoothed Saliency Pan)</option>
                <option value="blurred_backdrop">Blurred Cinema Backdrop + Caption Bands</option>
                <option value="center_crop">Full-Height Center Crop</option>
              </select>
            </label>
            <div className="row">
              <button
                type="button"
                className="btn primary"
                disabled={busy || !reframeInput.trim()}
                onClick={() => void handleReframe()}
              >
                <Smartphone size={14} /> Render 9:16 Vertical Reel
              </button>
            </div>
          </section>
        )}

        {tab === "cast" && (
          <section className="card">
            <h3>
              <span>Cross-Project Cast Vault ({snapshot.cast.length})</span>
            </h3>
            <div className="grid-2">
              <label className="field">
                Character Name
                <input value={castName} onChange={(e) => setCastName(e.target.value)} placeholder="e.g. Pip" />
              </label>
              <label className="field">
                Default Voice
                <select value={castVoice} onChange={(e) => setCastVoice(e.target.value)}>
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              Visual Look & Wardrobe Bible
              <textarea
                value={castLook}
                onChange={(e) => setCastLook(e.target.value)}
                placeholder="Consistent age, face, hair, outfit, and rendering style..."
              />
            </label>
            <div className="row">
              <button type="button" className="btn primary" disabled={busy} onClick={() => void handleSaveCast()}>
                <Users size={14} /> Save Character to Vault
              </button>
            </div>
            {snapshot.cast.map((c) => (
              <div key={c.id} className="banner">
                <div>
                  <strong>{c.name}</strong> <span className="muted">({c.voice ?? "no voice"})</span>
                  <div className="muted">{c.look}</div>
                </div>
                <span className="badge">{c.projects_synced.length} proj</span>
              </div>
            ))}
          </section>
        )}

        {tab === "voice" && (
          <>
            <section className="card">
              <h3>
                <span>Secure Gemini API Key Vault</span>
                <span className={`badge ${snapshot.session.gemini_api_configured ? "ok" : "warn"}`}>
                  {snapshot.session.gemini_api_configured
                    ? `Saved (...${snapshot.session.gemini_key_ending})`
                    : "Not configured"}
                </span>
              </h3>
              <p className="muted">
                Verified with Google and stored as a local plaintext file. Use a private data directory and a trusted host.
              </p>
              <div className="row">
                <input
                  type="password"
                  style={{ flex: 1 }}
                  placeholder="Paste Google AI Studio key (AIza... or AQ...)"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                />
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || apiKeyInput.trim().length < 20}
                  onClick={() => void handleSaveKey()}
                >
                  <KeyRound size={14} /> Verify & Save
                </button>
              </div>
            </section>

            <section className="card">
              <h3>
                <span>Gemini 3.8 TTS Narration Studio</span>
                <span className="badge">-16 LUFS Stereo</span>
              </h3>
              <div className="grid-2">
                <label className="field">
                  Narrator Voice
                  <select value={ttsVoice} onChange={(e) => setTtsVoice(e.target.value)}>
                    {VOICE_OPTIONS.map((v) => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Delivery Style (short cue)
                  <input placeholder="e.g. warm documentary" value={ttsStyle} onChange={(e) => setTtsStyle(e.target.value)} />
                </label>
              </div>
              <label className="field">
                Narration Script
                <textarea placeholder="Enter narration script..." value={ttsText} onChange={(e) => setTtsText(e.target.value)} />
              </label>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !ttsText.trim() || !snapshot.session.gemini_api_configured}
                  onClick={() => void handleNarrate()}
                >
                  <Mic size={14} /> Record Narration
                </button>
              </div>
            </section>

            <section className="card">
              <h3>
                <span>Lyria 3.5 AI Soundtrack Composer</span>
                <span className="badge">44.1 kHz Stereo</span>
              </h3>
              <div className="grid-2">
                <label className="field">
                  Duration / Model
                  <select value={musicMode} onChange={(e) => setMusicMode(e.target.value as "clip_30s" | "full_song")}>
                    <option value="clip_30s">30s Loop / Clip (lyria-3-clip-preview)</option>
                    <option value="full_song">Full Song (lyria-3.5)</option>
                  </select>
                </label>
                <label className="field">
                  Attach to Timeline EDL
                  <select value={musicAttachEdl ? "yes" : "no"} onChange={(e) => setMusicAttachEdl(e.target.value === "yes")}>
                    <option value="yes">Yes, set as project music bed</option>
                    <option value="no">Save file only</option>
                  </select>
                </label>
              </div>
              <label className="field">
                Music Prompt
                <input placeholder="e.g. warm acoustic guitar with subtle atmospheric synth pad" value={musicPrompt} onChange={(e) => setMusicPrompt(e.target.value)} />
              </label>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !musicPrompt.trim() || !snapshot.session.gemini_api_configured}
                  onClick={() => void handleScoreMusic()}
                >
                  <Music size={14} /> Generate Soundtrack
                </button>
              </div>
            </section>

            <section className="card">
              <h3>
                <span>Short-Form Captions & SRT</span>
                <span className="badge">{snapshot.session.whisper_available ? "Whisper Ready" : "Gemini / Manual"}</span>
              </h3>
              <div className="grid-3">
                <label className="field">
                  Source MP4 Path
                  <input placeholder="Local MP4 path..." value={capInput} onChange={(e) => setCapInput(e.target.value)} />
                </label>
                <label className="field">
                  Caption Style
                  <select value={capStyle} onChange={(e) => setCapStyle(e.target.value as typeof capStyle)}>
                    <option value="bold_pop">Bold Pop (Short-Form)</option>
                    <option value="highlight_box">Highlight Box</option>
                    <option value="clean_cinema">Clean Cinema</option>
                    <option value="lower_band">Dark Lower Band</option>
                    <option value="srt_only">SRT Subtitle File Only</option>
                  </select>
                </label>
                <label className="field">
                  Letter Case
                  <select value={capLetters} onChange={(e) => setCapLetters(e.target.value as typeof capLetters)}>
                    <option value="capitals">ALL CAPS</option>
                    <option value="as_said">As Said</option>
                    <option value="lowercase">lowercase</option>
                  </select>
                </label>
              </div>
              <label className="field">
                Optional Transcript Override (aligns to audio)
                <input placeholder="Leave blank to auto-transcribe..." value={capText} onChange={(e) => setCapText(e.target.value)} />
              </label>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy || !capInput.trim()}
                  onClick={() => void handleCaptions()}
                >
                  <Captions size={14} /> Generate Captions
                </button>
              </div>
            </section>
          </>
        )}

        {tab === "queue" && (
          <>
            <section className="card">
              <h3>
                <span>Durable Job Queue & Credit Ledger</span>
                <span className="badge">Completed Flow quotes: {snapshot.ledger_summary.total_credits_spent} cr</span>
              </h3>
              {snapshot.jobs.length === 0 ? (
                <p className="muted">No jobs recorded for project "{snapshot.project}" yet.</p>
              ) : (
                snapshot.jobs.map((j) => {
                  const outs = (j.result?.outputs as { index?: number; output_path?: string; interaction_id?: string }[] | undefined) ?? [];
                  return (
                    <div key={j.id} className="card">
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <strong>
                          {j.id} · {j.kind} ({j.engine})
                        </strong>
                        <div className="row">
                          {(j.status === "queued" || j.status === "awaiting_confirmation") && (
                            <button
                              type="button"
                              className="btn"
                              disabled={busy}
                              onClick={() => void bridge.callTool("flow_cancel", { job_id: j.id }).then(() => refresh())}
                            >
                              Cancel
                            </button>
                          )}
                          {(j.status === "failed" || j.status === "awaiting_user_browser_action") && (
                            <button
                              type="button"
                              className="btn"
                              disabled={busy}
                              onClick={() => void bridge.callTool("flow_retry", { job_id: j.id }).then(() => refresh())}
                            >
                              Retry
                            </button>
                          )}
                          <span className={`badge ${j.status === "done" ? "ok" : j.status === "failed" ? "warn" : ""}`}>
                            {j.status} ({j.progress}%)
                          </span>
                        </div>
                      </div>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${j.progress}%` }} />
                      </div>
                      <div className="muted">{j.error ?? j.note ?? "Ready"}</div>
                      {outs.map((o, oi) => (
                        <div key={oi} className="banner" style={{ flexWrap: "wrap" }}>
                          <span className="mono">Scene {o.index ?? oi + 1}: {o.output_path}</span>
                          {o.output_path && /\.mp4$/i.test(o.output_path) && (
                            <div className="row">
                              <button
                                type="button"
                                className="btn"
                                onClick={() => {
                                  setEditSourceVideo(o.output_path ?? "");
                                  if (o.interaction_id) setEditInteractionId(o.interaction_id);
                                  setTab("storyboard");
                                }}
                              >
                                Edit / Extend
                              </button>
                              <button
                                type="button"
                                className="btn"
                                onClick={() => {
                                  setReframeInput(o.output_path ?? "");
                                  setTab("reframe");
                                }}
                              >
                                9:16 Reframe
                              </button>
                              <button
                                type="button"
                                className="btn"
                                onClick={() => {
                                  setCapInput(o.output_path ?? "");
                                  setTab("voice");
                                }}
                              >
                                Captions
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })
              )}
            </section>

            <section className="card">
              <h3>
                <span>Flow CDP Project Asset Library (0-Credit Re-Download)</span>
                <button type="button" className="btn" disabled={busy || !snapshot.session.signed_in} onClick={() => void handleLoadAssets()}>
                  <Download size={14} /> Load Flow Assets
                </button>
              </h3>
              {flowAssets.length === 0 ? (
                <p className="muted">Click "Load Flow Assets" when Flow CDP is signed in to browse and download existing tiles.</p>
              ) : (
                flowAssets.map((a) => (
                  <div key={a.id} className="banner">
                    <span>
                      <strong>{a.title}</strong> <span className="badge">{a.kind}</span>
                    </span>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        void bridge
                          .callTool("flow_download_asset", { project: snapshot.project, asset: a.id, quality: "original" })
                          .then((r) => {
                            const out = (r.result as { output_path?: string } | undefined)?.output_path;
                            setNotice(out ? `Downloaded -> ${out}` : "Downloaded asset.");
                          })
                          .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                      }
                    >
                      <Download size={14} /> Download (0 cr)
                    </button>
                  </div>
                ))
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

export function HostedApp() {
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>(undefined);
  const [initialSnapshot, setInitialSnapshot] = useState<StudioSnapshot | undefined>(undefined);
  const [initialTab, setInitialTab] = useState<TabId | undefined>(undefined);
  const [partialScenes, setPartialScenes] = useState<{ prompt?: string; type?: string; duration?: number }[]>([]);

  // All handlers are registered inside onAppCreated BEFORE connect() runs.
  const { app } = useApp({
    appInfo: { name: "G-Flow Pro Studio", version: "1.0.0" },
    capabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    onAppCreated(created) {
      created.onhostcontextchanged = (next) =>
        setHostContext((cur) => ({ ...cur, ...next }));
      created.ontoolinputpartial = (params) => {
        const scenes = (params.arguments as { scenes?: { prompt?: string; type?: string; duration?: number }[] } | undefined)?.scenes;
        if (Array.isArray(scenes)) setPartialScenes(scenes);
      };
      created.ontoolinput = () => setPartialScenes([]);
      created.ontoolresult = (result) => {
        setPartialScenes([]);
        const sc = result.structuredContent as { snapshot?: StudioSnapshot; active_tab?: TabId } | undefined;
        if (sc?.snapshot) setInitialSnapshot(sc.snapshot);
        if (sc?.active_tab) setInitialTab(sc.active_tab);
      };
      created.onteardown = async () => ({});
    },
  });

  useHostStyles(app);

  useEffect(() => {
    if (app) setHostContext(app.getHostContext());
  }, [app]);

  const caps = app?.getHostCapabilities();
  const bridge: ActionBridge = {
    canMessage: Boolean(caps?.message),
    canUpdateContext: Boolean(caps?.updateModelContext),
    callTool: async (name, args) => {
      if (!app) throw new Error("MCP App bridge is not connected yet.");
      const res = await app.callServerTool({ name, arguments: args });
      if (res.isError) {
        const msg = res.content?.find((c) => c.type === "text");
        throw new Error(msg && "text" in msg ? msg.text : "Tool call failed.");
      }
      return (res.structuredContent as Record<string, unknown> | undefined) ?? {};
    },
    sendMessage: app
      ? async (text) => {
          await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
        }
      : undefined,
    updateContext: app
      ? async (text, project) => {
          await app.updateModelContext({
            content: [
              {
                type: "text",
                text,
                _meta: {
                  "com.google.antigravity/ui": {
                    label: "G-Flow Shot Draft",
                    description: `Draft shot for project ${project}`,
                  },
                },
              } as never,
              {
                type: "resource_link",
                uri: `flow://projects/${encodeURIComponent(project)}/manifest`,
                name: `${project} manifest`,
                title: `${project} manifest`,
                mimeType: "application/json",
              } as never,
            ],
          });
        }
      : undefined,
  };

  return (
    <StudioWorkspace
      app={app}
      bridge={bridge}
      hostContext={hostContext}
      initialSnapshot={initialSnapshot}
      initialTab={initialTab}
      partialScenes={partialScenes}
      standalone={false}
    />
  );
}

export function StandaloneApp() {
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [initialTab, setInitialTab] = useState<TabId | undefined>(undefined);
  const [bootError, setBootError] = useState<string | null>(null);
  const started = useRef(false);
  const [project, setProject] = useState<string>();
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const handoff = params.get("handoff") ?? undefined;
    // Strip opaque handoff token from address bar immediately
    if (handoff) {
      window.history.replaceState({}, "", window.location.pathname + "?standalone=1");
    }
    fetch("/api/handoff/consume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handoff }),
    })
      .then((r) => r.json())
      .then((data: { session_token?: string; project?: string; tab?: TabId; error?: string }) => {
        if (!data.session_token) throw new Error(data.error ?? "Failed to initialize standalone session.");
        tokenRef.current = data.session_token;
        setProject(data.project);
        setSessionToken(data.session_token);
        if (data.tab) setInitialTab(data.tab);
      })
      .catch((err) => setBootError(err instanceof Error ? err.message : String(err)));
  }, []);

  const bridge: ActionBridge = {
    canMessage: false,
    canUpdateContext: false,
    callTool: async (name, args) => {
      const res = await fetch("/api/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gflow-session": tokenRef.current ?? "",
        },
        body: JSON.stringify({ name, arguments: args }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) throw new Error(String(data.error ?? "Standalone action failed."));
      return data;
    },
  };

  if (bootError) {
    return (
      <div className="studio-body">
        <div className="banner error">{bootError}</div>
      </div>
    );
  }
  if (!sessionToken) {
    return (
      <div className="studio-body">
        <div className="banner">Connecting to local G-Flow Pro Studio...</div>
      </div>
    );
  }

  return <StudioWorkspace app={null} bridge={bridge} initialProject={project} initialTab={initialTab} standalone={true} />;
}
