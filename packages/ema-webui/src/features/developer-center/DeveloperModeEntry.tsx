"use client";

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import styles from "@/app/dashboard/page.module.css";

export function DeveloperModeEntry() {
  const [enabling, setEnabling] = useState(false);
  const [error, setError] = useState("");
  async function enable() {
    setEnabling(true);
    setError("");
    try {
      const response = await fetch("/api/v1beta1/developer/mode", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      if (!response.ok) throw new Error("Developer Mode 启用失败");
      window.location.assign("/developer");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Developer Mode 启用失败",
      );
      setEnabling(false);
    }
  }
  return (
    <div>
      <button
        type="button"
        className={styles.actorSettingsMenuItem}
        disabled={enabling}
        onClick={() => void enable()}
      >
        <span className={styles.actorSettingsMenuIcon}>
          <ShieldCheck aria-hidden="true" />
        </span>
        <span className={styles.actorSettingsMenuText}>
          <span className={styles.actorSettingsMenuTitle}>Developer Mode</span>
          <span className={styles.actorSettingsMenuDescription}>
            仅 Owner 会话可启用；正式域保持只读
          </span>
        </span>
      </button>
      {error ? (
        <p role="alert" className={styles.actorLifeLogWarning}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
