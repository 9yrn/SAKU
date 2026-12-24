import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import "./styles/app.css";

const App = React.lazy(() => import("./App").then((m) => ({ default: m.App })));
const QuickSakuWindow = React.lazy(() =>
  import("./components/QuickSakuWindow").then((m) => ({ default: m.QuickSakuWindow })),
);

const isQuickWindow = new URLSearchParams(window.location.search).get("quick") === "1";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Suspense fallback={null}>{isQuickWindow ? <QuickSakuWindow /> : <App />}</Suspense>
  </React.StrictMode>,
);
