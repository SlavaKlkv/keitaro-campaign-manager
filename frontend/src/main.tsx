import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/global.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PaginationLab } from "./components/PaginationLab";

const isPaginationLab =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("lab") === "pagination";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      {isPaginationLab ? <PaginationLab /> : <App />}
    </ErrorBoundary>
  </StrictMode>
);
