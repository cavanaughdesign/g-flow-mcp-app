import { useCallback, useEffect, useRef, useState } from "react";
import type { App as McpApp } from "@modelcontextprotocol/ext-apps";

export interface FullscreenState {
  isFullscreen: boolean;
  canUseHostFullscreen: boolean;
  copyableUrl: string | null;
  error: string | null;
  toggleFullscreen: () => Promise<void>;
  dismissCopyableUrl: () => void;
}

export function useFullscreen(options: {
  app: McpApp | null;
  project: string;
  activeTab: string;
  fallbackUrl: string;
  hostDisplayMode?: string;
  availableDisplayModes?: string[];
}): FullscreenState {
  const { app, project, activeTab, fallbackUrl, hostDisplayMode, availableDisplayModes } = options;
  const [isFullscreen, setIsFullscreen] = useState(hostDisplayMode === "fullscreen");
  const [copyableUrl, setCopyableUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hadNativeFullscreen = useRef(false);

  const canUseHostFullscreen = Boolean(availableDisplayModes?.includes("fullscreen"));

  useEffect(() => {
    if (hostDisplayMode) {
      setIsFullscreen(hostDisplayMode === "fullscreen");
    }
  }, [hostDisplayMode]);

  useEffect(() => {
    const sync = () => {
      if (document.fullscreenElement) {
        hadNativeFullscreen.current = true;
        setIsFullscreen(true);
      } else if (hadNativeFullscreen.current) {
        hadNativeFullscreen.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    setError(null);

    // 1. Standalone browser tab: use native Browser Fullscreen API with CSS viewport fallback
    if (!app) {
      if (isFullscreen && !document.fullscreenElement) {
        setIsFullscreen(false);
        return;
      }
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
          setIsFullscreen(false);
        } else if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
          setIsFullscreen(true);
        } else {
          setIsFullscreen(true);
        }
      } catch {
        // Headless or policy-restricted frames fall back to full-viewport CSS mode
        setIsFullscreen((v) => !v);
      }
      return;
    }

    // 2. Host-supported MCP display mode fullscreen
    const ctx = app.getHostContext();
    const currentlyFull = ctx?.displayMode === "fullscreen" || isFullscreen;
    if (ctx?.availableDisplayModes?.includes("fullscreen")) {
      try {
        const res = await app.requestDisplayMode({
          mode: currentlyFull ? "inline" : "fullscreen",
        });
        setIsFullscreen(res.mode === "fullscreen");
        if (currentlyFull || res.mode === "fullscreen") return;
      } catch {
        // Fall through to secure loopback pop-out fallback.
      }
    }

    // 3. Secure loopback browser pop-out with one-time handoff token
    let popOutUrl = fallbackUrl;
    try {
      const handoffRes = await app.callServerTool({
        name: "app_issue_fullscreen_handoff",
        arguments: { project, tab: activeTab },
      });
      const sc = handoffRes.structuredContent as { url?: string } | undefined;
      if (sc?.url) popOutUrl = sc.url;
    } catch {
      // Keep base loopback URL if handoff issuance fails.
    }

    if (!popOutUrl) {
      setError("Standalone Studio is unavailable. Check the loopback port.");
      return;
    }
    if (app.getHostCapabilities()?.openLinks) {
      try {
        const opened = await app.openLink({ url: popOutUrl });
        if (!opened.isError) return;
      } catch {
        // Reveal copyable URL fallback below.
      }
    }

    setCopyableUrl(popOutUrl);
  }, [app, project, activeTab, fallbackUrl, isFullscreen]);

  return {
    isFullscreen,
    canUseHostFullscreen,
    copyableUrl,
    error,
    toggleFullscreen,
    dismissCopyableUrl: () => setCopyableUrl(null),
  };
}
