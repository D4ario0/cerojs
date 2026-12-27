// @vitest-environment happy-dom
import { expectError } from "cerojs/testing";
import { act, createElement, StrictMode, type FunctionComponent } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import {
  createApp,
  createSSRApp,
  defineComponent,
  h,
  nextTick,
  type Component,
  effectScope,
} from "vue";
import { renderToString as renderVue } from "vue/server-renderer";
import * as ReactCamera from "cerojs/browser/camera/react";
import * as VueCamera from "cerojs/browser/camera/vue";
import * as ReactClipboard from "cerojs/browser/clipboard/react";
import * as VueClipboard from "cerojs/browser/clipboard/vue";
import * as ReactLocation from "cerojs/browser/geolocation/react";
import * as VueLocation from "cerojs/browser/geolocation/vue";
import { stored as keep } from "cerojs/browser/storage";
import * as ReactStorage from "cerojs/browser/storage/react";
import * as VueStorage from "cerojs/browser/storage/vue";
import * as ReactPermissions from "cerojs/browser/permissions/react";
import * as VuePermissions from "cerojs/browser/permissions/vue";
import { Ref } from "cerojs/state";
import * as ReactRef from "cerojs/state/ref/react";
import * as VueRef from "cerojs/state/ref/vue";

const writeText = vi.fn(async (_text: string) => {});
let key = "";
let at: HTMLElement;
let count = 0;

beforeEach(() => {
  key = `k${count++}`;
  at = document.body.appendChild(document.createElement("div"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  at.remove();
});

const click = (index = 0) => at.querySelectorAll("button")[index]!.click();
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Run as a server does, without a window. */
const onServer = async <T>(run: () => T | Promise<T>): Promise<T> => {
  vi.stubGlobal("window", undefined);
  try {
    return await run();
  } finally {
    vi.unstubAllGlobals();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  }
};

/** The same behaviour, whatever the framework. `mount` returns what unmounts it again. */
const frameworks: [
  string,
  {
    counter: (ref: Ref.Ref<number>, renders?: () => void) => unknown;
    stored: (key: string) => unknown;
    copy: () => unknown;
    permission: () => unknown;
    location: () => unknown;
    camera: () => unknown;
    mount: (component: any, times?: number) => Promise<() => Promise<void>>;
    render: (component: any) => Promise<string>;
    hydrate: (component: any) => Promise<{ unmount: () => Promise<void>; problems: unknown[] }>;
    flush: (run: () => unknown) => Promise<void>;
  },
][] = [
  [
    "React",
    {
      counter: (ref, renders) => () => {
        renders?.();
        return createElement("p", null, ReactRef.useValue(ref));
      },
      stored: (key) => () => {
        const [value, set] = ReactStorage.useStored(key, { n: 0 }); // a new object on every render, on purpose
        return createElement(
          "button",
          { onClick: () => set((current) => ({ n: current.n + 1 })) },
          value.n,
        );
      },
      copy: () => () => {
        const { copied, copy } = ReactClipboard.useCopy(20);
        return createElement(
          "button",
          { onClick: () => void copy("link") },
          copied ? "Copied" : "Copy",
        );
      },
      permission: () => () =>
        createElement("p", null, String(ReactPermissions.usePermission("camera"))),
      location: () => () => {
        const { position, error } = ReactLocation.useGeolocation();
        return createElement(
          "p",
          null,
          position ? position.coords.latitude : error ? error._tag : "looking",
        );
      },
      camera: () => () => {
        const { video, status, torch, error, start, setTorch } = ReactCamera.useCamera();
        return createElement(
          "div",
          null,
          createElement("video", { ref: video }),
          createElement("button", { onClick: () => void start() }),
          createElement("button", { onClick: () => void setTorch(true) }),
          `${status} ${torch} ${error?._tag}`,
        );
      },
      async mount(component: FunctionComponent, times = 1) {
        const root = createRoot(at);
        await act(async () =>
          root.render(
            createElement(
              StrictMode,
              null,
              ...Array.from({ length: times }, () => createElement(component)),
            ),
          ),
        );
        return () => act(async () => root.unmount());
      },
      render: async (component: FunctionComponent) => renderToString(createElement(component)),
      async hydrate(component: FunctionComponent) {
        const problems: unknown[] = [];
        let root!: ReturnType<typeof hydrateRoot>;
        await act(async () => {
          root = hydrateRoot(at, createElement(component), {
            onRecoverableError: (error) => problems.push(error),
          });
        });
        return { unmount: () => act(async () => root.unmount()), problems };
      },
      flush: (run) =>
        act(async () => {
          await run();
        }),
    },
  ],
  [
    "Vue",
    {
      counter: (ref, renders) =>
        defineComponent({
          setup() {
            const value = VueRef.useValue(ref);
            return () => {
              renders?.();
              return h("p", value.value);
            };
          },
        }),
      stored: (key) =>
        defineComponent({
          setup() {
            const value = VueStorage.useStored(key, { n: 0 });
            return () =>
              h(
                "button",
                {
                  onClick: () => {
                    value.value = { n: value.value.n + 1 };
                  },
                },
                value.value.n,
              );
          },
        }),
      copy: () =>
        defineComponent({
          setup() {
            const { copied, copy } = VueClipboard.useCopy(20);
            return () =>
              h("button", { onClick: () => void copy("link") }, copied.value ? "Copied" : "Copy");
          },
        }),
      permission: () =>
        defineComponent({
          setup() {
            const state = VuePermissions.usePermission("camera");
            return () => h("p", String(state.value));
          },
        }),
      location: () =>
        defineComponent({
          setup() {
            const at = VueLocation.useGeolocation();
            return () =>
              h(
                "p",
                at.value.position
                  ? at.value.position.coords.latitude
                  : at.value.error
                    ? at.value.error._tag
                    : "looking",
              );
          },
        }),
      camera: () =>
        defineComponent({
          setup() {
            const { video, state, start, setTorch } = VueCamera.useCamera();
            return () =>
              h("div", [
                h("video", { ref: video }),
                h("button", { onClick: () => void start() }),
                h("button", { onClick: () => void setTorch(true) }),
                `${state.value.status} ${state.value.torch} ${state.value.error?._tag}`,
              ]);
          },
        }),
      async mount(component: Component, times = 1) {
        const app = createApp({ render: () => Array.from({ length: times }, () => h(component)) });
        app.mount(at);
        await nextTick();
        return async () => app.unmount();
      },
      render: async (component: Component) => renderVue(createSSRApp(component)),
      async hydrate(component: Component) {
        const problems: unknown[] = [];
        vi.spyOn(console, "warn").mockImplementation((...args) => void problems.push(args));
        vi.spyOn(console, "error").mockImplementation((...args) => void problems.push(args));
        const app = createSSRApp(component);
        app.mount(at);
        await nextTick();
        return { unmount: async () => app.unmount(), problems };
      },
      flush: async (run) => {
        await run();
        await nextTick();
      },
    },
  ],
];

describe.each(frameworks)(
  "%s",
  (
    _name,
    { counter, stored, copy, permission, location, camera, mount, render, hydrate, flush },
  ) => {
    it("useValue follows a Ref, renders only on a change, and stops with the component", async () => {
      const cart = Ref.make({ items: 1, note: "" });
      let listening = 0;
      const items = cart.map((value) => value.items);
      const counted = {
        ...items,
        subscribe: (listener: (value: number) => void) => {
          listening++;
          const stop = items.subscribe(listener);
          return () => {
            listening--;
            stop();
          };
        },
      };
      const renders = vi.fn();
      const unmount = await mount(counter(counted as unknown as Ref.Ref<number>, renders));
      expect(at.textContent).toBe("1");
      expect(listening).toBe(1);
      renders.mockClear();
      await flush(() => cart.update((value) => ({ ...value, note: "gift" })));
      expect(renders).not.toHaveBeenCalled();
      await flush(() => cart.update((value) => ({ ...value, items: 2 })));
      expect(at.textContent).toBe("2");
      await unmount();
      expect(listening).toBe(0);
    });

    it("useStored is shared and saved", async () => {
      const unmount = await mount(stored(key), 2);
      expect(at.textContent).toBe("00");
      await flush(() => click(0));
      await flush(() => click(1));
      expect(at.textContent).toBe("22");
      expect(localStorage.getItem(key)).toBe('{"n":2}');
      await flush(() => keep(key, { n: 0 }).set({ n: 9 }));
      expect(at.textContent).toBe("99");
      await unmount();
    });

    it("useStored matches the page of a server, then shows what was saved", async () => {
      localStorage.setItem(key, '{"n":7}');
      const component = stored(key);
      const html = await onServer(() => render(component));
      expect(html).toContain(">0<");
      at.innerHTML = html;
      const { unmount, problems } = await hydrate(component);
      expect(problems).toEqual([]);
      expect(at.textContent).toBe("7");
      await flush(() => click());
      expect(at.textContent).toBe("8");
      await unmount();
    });

    it("useCopy says so for a moment", async () => {
      const unmount = await mount(copy());
      expect(at.textContent).toBe("Copy");
      await flush(async () => {
        click();
        await wait(1);
      });
      expect(writeText).toHaveBeenCalledWith("link");
      expect(at.textContent).toBe("Copied");
      await flush(() => wait(40));
      expect(at.textContent).toBe("Copy");
      await unmount();
    });

    const device = (name: string, value: unknown) =>
      Object.defineProperty(navigator, name, { configurable: true, value });

    it("usePermission and useGeolocation match the page of a server, follow, and stop with the component", async () => {
      const status = Object.assign(new EventTarget(), { state: "prompt" });
      const remove = vi.spyOn(status, "removeEventListener");
      device("permissions", { query: async () => status });
      const component = permission();
      at.innerHTML = await onServer(() => render(component));
      const page = await hydrate(component);
      expect(page.problems).toEqual([]);
      await flush(() => wait(1));
      expect(at.textContent).toBe("prompt");
      await flush(() => {
        status.state = "granted";
        status.dispatchEvent(new Event("change"));
      });
      expect(at.textContent).toBe("granted");
      await page.unmount();
      expect(remove).toHaveBeenCalled();

      const clearWatch = vi.fn();
      let found!: PositionCallback;
      device("geolocation", {
        watchPosition: (ok: PositionCallback) => {
          found = ok;
          return 7;
        },
        clearWatch,
      });
      at.innerHTML = "";
      const place = location();
      at.innerHTML = await onServer(() => render(place));
      expect(at.textContent).toBe("looking");
      const map = await hydrate(place);
      expect(map.problems).toEqual([]);
      await flush(() => wait(1));
      await flush(() => found({ coords: { latitude: -2 } } as GeolocationPosition));
      expect(at.textContent).toBe("-2");
      await map.unmount();
      expect(clearWatch).toHaveBeenLastCalledWith(7);
    });

    it("useCamera shows the camera in its video, lights the torch, and turns off with the component", async () => {
      const stop = vi.fn();
      const track = Object.assign(new EventTarget(), {
        stop,
        getCapabilities: () => ({ torch: true }),
        getSettings: () => ({ torch: true }),
        applyConstraints: async () => {},
      });
      const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
      device("mediaDevices", { getUserMedia: async () => stream });
      const component = camera();
      expect(await onServer(() => render(component))).toContain("off undefined undefined");
      const unmount = await mount(component);
      const video = at.querySelector("video")!;
      Object.defineProperty(video, "srcObject", { writable: true, value: null });
      video.play = async () => {};
      await flush(async () => {
        click(0);
        await wait(1);
      });
      expect(at.textContent).toBe("on false undefined");
      expect(video.srcObject).toBe(stream);
      await flush(async () => {
        click(1);
        await wait(1);
      });
      expect(at.textContent).toBe("on true undefined");
      expect(stop).not.toHaveBeenCalled();
      await unmount();
      expect(stop).toHaveBeenCalledOnce();
    });

    it("a server follows nothing", async () => {
      const ref = Ref.make(1);
      const subscribe = vi.spyOn(ref, "subscribe");
      expect(await onServer(() => render(counter(ref)))).toContain("1");
      expect(subscribe).not.toHaveBeenCalled();
    });
  },
);

it("useCamera fails when there is no video to show it in", async () => {
  let react: ReturnType<typeof ReactCamera.useCamera> | undefined;
  renderToString(
    createElement(() => {
      react = ReactCamera.useCamera();
      return null;
    }),
  );
  await expectError(react!.start(), "CameraUnavailable");
  const vue = effectScope().run(() => VueCamera.useCamera())!;
  await expectError(vue.start(), "CameraUnavailable");
});

function checkTypes() {
  const [theme, setTheme] = ReactStorage.useStored<"light" | "dark">("t", "light");
  expectTypeOf(theme).toEqualTypeOf<"light" | "dark">();
  setTheme((current) => (current === "light" ? "dark" : "light"));
  // @ts-expect-error not a theme
  setTheme("blue");
  VueStorage.useStored("n", 0).value = 1;
  // @ts-expect-error a Ref is changed with the Ref
  VueRef.useValue(Ref.make(0)).value = 1;
}
