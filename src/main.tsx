import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import {bootstrapCloudSync} from "./cloudSync";
import "./styles.css";
import "./team.css";
import "./calendarScheduler.css";

const root = document.getElementById("root");
if (!root) throw new Error("Elemento #root em falta.");
// Cloud data is reconciled BEFORE components read their initial local drafts.
 // On an offline or unconfigured Worker the original local application still loads.
void bootstrapCloudSync().finally(()=>{
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});
