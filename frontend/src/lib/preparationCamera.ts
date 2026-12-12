import { watchCameraTracks } from "./liveFrame.ts";
import { cameraErrorMessage } from "./serviceState.ts";

type CameraDevices = Pick<MediaDevices, "getUserMedia" | "enumerateDevices" | "addEventListener" | "removeEventListener">;
type PreviewStatus = "off" | "opening" | "connected" | "denied" | "unavailable" | "disconnected" | "error";
type CameraPermission = "not-requested" | "granted" | "denied" | "undetermined";

export type PreparationCameraState = {
  status: PreviewStatus;
  permission: CameraPermission;
  devices: {id: string; label: string}[];
  deviceId: string;
  stream: MediaStream | null;
  detail: string;
};

export const initialPreparationCamera: PreparationCameraState = {
  status: "off",
  permission: "not-requested",
  devices: [],
  deviceId: "",
  stream: null,
  detail: "",
};

let pendingPreparation: Promise<MediaStream> | null = null;
export const preparationCameraOpening = () => pendingPreparation !== null;

export class PreparationCamera {
  private state: PreparationCameraState = initialPreparationCamera;
  private unwatch?: () => void;
  private request: Promise<MediaStream> | null = null;
  private inventory = 0;
  private disposed = false;

  private readonly media: CameraDevices | undefined;
  private readonly publish: (state: PreparationCameraState) => void;

  constructor(media: CameraDevices | undefined, publish: (state: PreparationCameraState) => void) {
    this.media = media;
    this.publish = publish;
    if (!media?.getUserMedia) {
      this.update({status: "unavailable", detail: "Camera preview requires HTTPS or localhost in a supported browser."});
      return;
    }
    media.addEventListener("devicechange", this.refreshDevices);
    void this.refreshDevices();
  }

  private update(change: Partial<PreparationCameraState>) {
    this.state = {...this.state, ...change};
    if (!this.disposed) this.publish(this.state);
  }

  private refreshDevices = async () => {
    const inventory = ++this.inventory;
    try {
      const inputs = (await this.media?.enumerateDevices())?.filter(device => device.kind === "videoinput") ?? [];
      if (this.disposed || inventory !== this.inventory) return;
      const devices = inputs.flatMap((device, index) => device.deviceId
        ? [{id: device.deviceId, label: device.label || `Camera ${index + 1}`}] : []);
      const activeId = this.state.stream?.getVideoTracks()[0]?.getSettings().deviceId;
      // An empty or anonymized inventory alone does not establish that a live track ended.
      if (activeId && devices.length && !devices.some(device => device.id === activeId)) {
        this.disconnect();
      }
      const deviceId = this.state.status === "opening" || devices.some(device => device.id === this.state.deviceId)
        ? this.state.deviceId : "";
      this.update({devices, deviceId});
    } catch {
      // Discovery is best effort. A request made by the user can still open the browser default.
    }
  };

  select(deviceId: string) {
    if (this.disposed || this.state.status === "opening") return;
    if (this.state.stream) void this.open(deviceId);
    else this.update({deviceId});
  }

  async open(deviceId = this.state.deviceId) {
    if (this.disposed || !this.media?.getUserMedia || this.state.status === "opening") return;
    if (preparationCameraOpening()) {
      this.update({status: "error", detail: "Finish the earlier camera permission prompt, then try again."});
      return;
    }
    this.release();
    this.update({status: "opening", deviceId, stream: null, detail: ""});
    try {
      const request = this.media.getUserMedia({
        audio: false,
        video: deviceId ? {deviceId: {exact: deviceId}} : true,
      });
      this.request = pendingPreparation = request;
      const stream = await request;
      if (this.disposed || this.request !== request) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.unwatch = watchCameraTracks(stream.getVideoTracks(), this.disconnect);
      this.update({stream, status: "connected", permission: "granted"});
    } catch (error) {
      if (this.disposed) return;
      const name = error && typeof error === "object" && "name" in error ? error.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        this.update({status: "denied", permission: "denied", detail: cameraErrorMessage(error)});
      } else {
        const unavailable = name === "NotFoundError" || name === "OverconstrainedError";
        this.update({status: unavailable ? "unavailable" : "error",
          permission: this.state.permission === "granted" ? "granted" : "undetermined",
          deviceId: unavailable ? "" : deviceId, detail: cameraErrorMessage(error)});
      }
    } finally {
      if (this.request && pendingPreparation === this.request) pendingPreparation = null;
      this.request = null;
      if (!this.disposed) void this.refreshDevices();
    }
  }

  private disconnect = () => {
    this.release();
    this.update({status: "disconnected", stream: null, detail: "Reconnect or choose another camera, then enable the preview."});
    void this.refreshDevices();
  };

  private release() {
    this.unwatch?.();
    this.unwatch = undefined;
    this.state.stream?.getTracks().forEach(track => track.stop());
  }

  close() {
    if (this.state.status === "opening") return;
    this.release();
    this.update({status: "off", stream: null, detail: ""});
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.media?.removeEventListener("devicechange", this.refreshDevices);
    this.release();
  }
}
