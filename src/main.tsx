import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { QuickSakuWindow } from "./components/QuickSakuWindow";
import "./styles/app.css";

const isQuickWindow = new URLSearchParams(window.location.search).get("quick") === "1";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isQuickWindow ? <QuickSakuWindow /> : <App />}</React.StrictMode>,
);
