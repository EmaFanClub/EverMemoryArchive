import * as T from "three";

// Own staged rigs and one rollback generation. The host keeps the live visit,
// including its pending speech and UI, even when the behavior module changes.
function release(take) {
  const used = new Set();
  for (const a of take.actors)
    a.base.traverse((m) => {
      if (m.skeleton && !used.has(m.skeleton)) {
        m.skeleton.dispose();
        used.add(m.skeleton);
      }
    });
}

export function createRoomPatcher({ $, read, json, sync, toast, boundary, setOutdated, install, act, updateTuning }) {
  let prev, patching = false, refused = "", failed = false;

  async function patch(force = false) {
    const { env } = read();
    if (patching || !env) return;
    patching = true;
    let meta, staged, style;
    try {
      meta = await json("revision");
      const loaded=document.documentElement.dataset.shell;
      const outdated = !!(loaded && meta.shell !== loaded);
      setOutdated(outdated);
      if(outdated && read().active) {
        sync("请刷新房间",false);
        if(force) toast("入口已更新 · 发送或保存草稿后刷新，不会自动重载");
        return;
      }
      if (read().active && meta.seq === read().active.seq) {
        refused = "";
        failed = false;
        sync("热更就绪");
        if (force) toast("已是最新版本");
        return;
      }
      if (meta.seq === refused && !force) return;
      const r = meta.revs,
        f = (k) => k + "?v=" + r[k],
        changed = (k) => !read().active || r[k] !== read().active.revs[k];
      const [optics, ai, rig, params, cue, css] = await Promise.all([
        import(new URL(f("camera.mjs"), import.meta.url).href),
        import(new URL(f("behavior.mjs"), import.meta.url).href),
        import(new URL(f("rig.mjs"), import.meta.url).href),
        json(f("tuning.json")),
        r["cue.json"] ? json(f("cue.json")) : null,
        changed("room.css")
          ? fetch(f("room.css")).then((a) => {
              if (!a.ok) throw Error();
              return a.text();
            })
          : null,
      ]);
      if (
        !["initial", "step", "validate", "perform", "description"].every(
          (k) => typeof ai[k] === "function",
        )
      )
        throw Error("动作模块不完整");
      ai.validate(params);
      if (
        !["fly", "truck", "pointOfView", "resetPlayerView"].every((k) => typeof optics[k] === "function") ||
        optics.modes?.length !== 3
      )
        throw Error("镜头模块不完整");
      if (css !== null) {
        if (
          !css.includes("#room") ||
          !css.includes("#dock") ||
          (css.match(/{/g) || []).length !== (css.match(/}/g) || []).length
        )
          throw Error("样式不完整");
        style = document.createElement("style");
        style.textContent = css;
        style.id = "style";
      }
      const { active, s } = read();
      const state = s ? structuredClone(s) : ai.initial();
      if(state.house)delete state.house.ask;
      const replace = changed("rig.mjs");
      const stage = replace ? new T.Group() : active.stage;
      staged = replace ? rig.createRoomRig(stage, env.assets, boundary.note) : null;
      const pose = staged || active.rig;
      if (!pose?.driveLive || pose.actors?.length !== 2) throw Error("模型驱动不合适");
      // Never let a preflight with cloned actor identities reset a running
      // stride, consume input or attach UI handlers. Only exercise a fresh rig.
      if (staged) {
        if (!s) ai.step(state, { x: 0, z: 0 }, params, 1 / 60);
        staged.driveLive(ai.homePose?.(state) ?? state, params, { preview: true });
        staged.inheritMotion?.(active?.rig);
      }
      for (let unit of pose.actors)
        if (!Number.isFinite(unit.B.Head.matrixWorld.determinant())) throw Error("姿势不合法");
      const old = active,
        next = { ...meta, ai, optics, rig: pose, stage, params, cue, css: css ?? old?.css };
      if (old) {
        if (prev && prev.rig !== old.rig && prev.rig !== pose) release(prev.rig);
        prev = old;
      } else if (env.stage) env.scene.remove(env.stage);
      if (style) $("#style").replaceWith(style);
      install(next, !old);
      if (old && cue && cue.id !== old.cue?.id) act(cue.gesture);
      if (old && changed("tuning.json")) {
        updateTuning(params, old.params);
      }
      refused = "";
      failed = false;
      sync(old ? "已热更" : "热更就绪");
      if (old) toast("房间已更新 · 继续刚才的动作");
    } catch (e) {
      if (staged && staged !== read().active?.rig) release(staged);
      const { active } = read();
      refused = meta?.seq || "";
      sync(active ? "保留旧版" : "加载失败", false);
      if (!active) throw e;
      if (!failed || force)
        toast(meta ? "新版本未通过检查，继续使用上一版。" : "房间服务暂时不可达，本地动作仍可用。");
      failed = true;
    } finally {
      patching = false;
    }
  }
  function fallBack() {
    const { active } = read();
    if (!prev) {
      sync("动作恢复中", false);
      // Keep the loop alive: input, a new snapshot or a patch can recover.
      return;
    }
    refused = active.seq;
    const last = prev;
    prev = null;
    if (last.rig !== active.rig) release(active.rig);
    if (last.css) {
      let tag = document.createElement("style");
      tag.id = "style";
      tag.textContent = last.css;
      $("#style").replaceWith(tag);
    }
    // Failed simulation steps were already rolled back without rewinding a visit.
    install(last, true);
    sync("保留旧版", false);
    toast("新版本运行异常，已回到上一版。");
  }
  return { patch, fallBack, get held() { return !!refused; } };
}
