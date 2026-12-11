import assert from "node:assert/strict";
import test from "node:test";
import { PreparationCamera, preparationCameraOpening } from "./preparationCamera.ts";

const device = (deviceId, label = "", kind = "videoinput") => ({kind, deviceId, label});

function createStream(id) {
  const track = Object.assign(new EventTarget(), {
    readyState: "live",
    stops: 0,
    getSettings: () => ({deviceId: id}),
    stop() { this.stops++; this.readyState = "ended"; },
  });
  return {track, getVideoTracks: () => [track], getTracks: () => [track]};
}

function setup(inputs = [], request = async () => createStream("built-in")) {
  const calls = [];
  const devices = Object.assign(new EventTarget(), {
    inputs,
    async enumerateDevices() { return this.inputs; },
    async getUserMedia(constraints) {
      calls.push(constraints);
      return request(constraints);
    },
  });
  let state;
  const camera = new PreparationCamera(devices, next => { state = next; });
  return {camera, devices, calls, read: () => state};
}

test("camera discovery lists video inputs without requesting access or inventing device IDs", async () => {
  const {camera, calls, read} = setup([device("microphone", "Mic", "audioinput"), device("cam"), device("")]);
  await Promise.resolve();
  assert.deepEqual(calls, []);
  assert.equal(read().permission, "not-requested");
  assert.equal(read().status, "off");
  assert.deepEqual(read().devices, [{id: "cam", label: "Camera 1"}]);
  camera.dispose();
});

test("explicit selection acquires only video and refreshes labels after permission", async () => {
  const feed = createStream("built-in");
  const {camera, devices, calls, read} = setup([device("built-in")], async () => {
    devices.inputs = [device("built-in", "Integrated camera")];
    return feed;
  });
  await Promise.resolve();
  camera.select("built-in");
  assert.deepEqual(calls, []);
  await camera.open();
  assert.deepEqual(calls, [{audio: false, video: {deviceId: {exact: "built-in"}}}]);
  assert.equal(read().status, "connected");
  assert.equal(read().permission, "granted");
  assert.equal(read().devices[0].label, "Integrated camera");
  camera.close();
  assert.equal(read().status, "off");
  assert.equal(read().stream, null);
  assert.equal(feed.track.stops, 1);
  camera.dispose();
});

test("switching releases the previous track first and the replacement can disconnect", async () => {
  const original = createStream("built-in");
  const replacement = createStream("usb");
  const {camera, read} = setup([device("built-in"), device("usb")], async ({video}) => {
    if (video === true) return original;
    assert.equal(original.track.stops, 1);
    return replacement;
  });
  await camera.open();
  camera.select("usb");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(read().stream, replacement);
  original.track.dispatchEvent(new Event("ended"));
  assert.equal(read().status, "connected");
  replacement.track.dispatchEvent(new Event("ended"));
  assert.equal(read().status, "disconnected");
  assert.equal(read().stream, null);
  assert.equal(replacement.track.stops, 1);
  camera.dispose();
});

test("device inventory updates and removes the missing active selection", async () => {
  const {camera, devices, read} = setup([device("built-in"), device("usb")]);
  await camera.open("built-in");
  devices.inputs = [device("usb", "USB camera")];
  devices.dispatchEvent(new Event("devicechange"));
  await Promise.resolve();
  assert.equal(read().status, "disconnected");
  assert.equal(read().deviceId, "");
  assert.deepEqual(read().devices, [{id: "usb", label: "USB camera"}]);
  camera.dispose();
});

test("denied, missing and unsupported cameras never indicate readiness", async () => {
  for (const [name, status, permission] of [
    ["NotAllowedError", "denied", "denied"],
    ["NotFoundError", "unavailable", "undetermined"],
    ["NotReadableError", "error", "undetermined"],
  ]) {
    const {camera, read} = setup([], async () => { throw Object.assign(new Error(), {name}); });
    await camera.open();
    assert.equal(read().status, status);
    assert.equal(read().permission, permission);
    assert.equal(read().stream, null);
    camera.dispose();
  }
  let state;
  const unsupported = new PreparationCamera(undefined, next => { state = next; });
  await unsupported.open();
  assert.equal(state.status, "unavailable");
  assert.equal(state.permission, "not-requested");
  unsupported.dispose();
});

test("leaving during permission stops late tracks and blocks a concurrent preview", async () => {
  const feed = createStream("built-in");
  let accept;
  const first = setup([], () => new Promise(resolve => { accept = resolve; }));
  const pending = first.camera.open();
  first.camera.dispose();
  const next = setup();
  await next.camera.open();
  assert.equal(next.calls.length, 0);
  assert.equal(preparationCameraOpening(), true);
  accept(feed);
  await pending;
  assert.equal(feed.track.stops, 1);
  assert.equal(preparationCameraOpening(), false);
  await next.camera.open();
  assert.equal(next.read().status, "connected");
  next.camera.dispose();
});
