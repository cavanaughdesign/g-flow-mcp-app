import React from "react";
import { createRoot } from "react-dom/client";
import { HostedApp, StandaloneApp } from "./App.js";
import "./styles.css";

const isStandalone =
  window.parent === window ||
  new URLSearchParams(window.location.search).has("standalone");

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isStandalone ? <StandaloneApp /> : <HostedApp />}</React.StrictMode>,
);
