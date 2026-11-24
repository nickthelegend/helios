import { AudioInputSource, OsEventTypeList, waitForEvenAppBridge, type EvenAppBridge } from "@evenrealities/even_hub_sdk";
import { Controller } from "./controller.ts";
import { mountCompanion } from "./companion.ts";
import { Lens } from "./lens.ts";
import "./style.css";

const lens = new Lens();
const ctl = new Controller(lens);
const ui = mountCompanion(document.getElementById("app")!, ctl, lens);

/** CLICK is 0 and protobuf drops zero fields, so a present envelope without eventType is a tap. */
function typeOf(env?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!env) return null;
  return env.eventType ?? OsEventTypeList.CLICK_EVENT;
}

async function connectGlasses(): Promise<EvenAppBridge | null> {
  // Outside the Even app / simulator there is no native bridge; the phone UI still works.
  const host = (window as unknown as { flutter_inappwebview?: { callHandler?: unknown } }).flutter_inappwebview;
  if (typeof host?.callHandler !== "function") return null;
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 2500));
  return Promise.race([waitForEvenAppBridge(), timeout]);
}

const bridge = await connectGlasses();
if (bridge) {
  lens.attach(bridge);
  ctl.mic = (on) => bridge.audioControl(on, AudioInputSource.Glasses);
  ctl.exit = () => void bridge.shutDownPageContainer(1);
  bridge.onEvenHubEvent((event) => {
    const pcm = event.audioEvent?.audioPcm;
    if (pcm) {
      ctl.audio(pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm as ArrayLike<number>));
      return;
    }
    const sys = typeOf(event.sysEvent);
    const txt = typeOf(event.textEvent);
    const t = sys ?? txt;
    if (event.menuItemClickEvent) return;
    switch (t) {
      case OsEventTypeList.DOUBLE_CLICK_EVENT:
        return void ctl.doubleTap();
      case OsEventTypeList.CLICK_EVENT:
        return void ctl.tap();
      case OsEventTypeList.SCROLL_TOP_EVENT:
        return ctl.swipe(-1);
      case OsEventTypeList.SCROLL_BOTTOM_EVENT:
        return ctl.swipe(1);
      case OsEventTypeList.LONG_PRESS_EVENT:
        return void ctl.pressStart();
      case OsEventTypeList.LONG_PRESS_RELEASE_EVENT:
        return void ctl.pressEnd();
      case OsEventTypeList.SYSTEM_EXIT_EVENT:
      case OsEventTypeList.ABNORMAL_EXIT_EVENT:
        return ctl.stop();
    }
  });
}
ui.setGlasses(!!bridge);
ctl.start();
