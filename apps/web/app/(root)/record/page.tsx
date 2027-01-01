"use client";

import { useState, useRef, useCallback, useEffect, useLayoutEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Monitor,
  Square,
  Pause,
  Play,
  Save,
  Circle,
  Download,
  AlertCircleIcon,
  Video,
} from "lucide-react";
import { toast } from "sonner";
import {
  EXTENSION_TRANSFER_POLL_MS,
  EXTENSION_TRANSFER_TIMEOUT_MS,
  FACE_BUBBLE_CORNERS,
  type FaceBubbleCorner,
} from "@/constants";
import { createDefaultRecordingTitle, formatVideoDownloadFilename } from "@/lib/utils";
import { buildMediaRecorderOptions } from "@/lib/recordingOptions";
import { createRecordingComposition, type RecordingComposition } from "@/lib/recordingCompositor";
import {
  savePendingUpload,
  clearPendingUpload,
  getPendingUpload,
  type PendingUpload,
} from "@/lib/hooks/videoStore";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

type RecordingState = "idle" | "recording" | "paused" | "stopped";

function isExtensionTransferPending() {
  return window.location.search.includes("from=extension");
}

function isValidPendingRecording(pending: PendingUpload | null): pending is PendingUpload {
  return Boolean(pending && pending.blob.type.split(";")[0] === "video/webm" && pending.blob.size);
}

const CORNER_LABELS: Record<FaceBubbleCorner, string> = {
  "top-left": "Top left",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
};

export default function Record() {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const compositionRef = useRef<RecordingComposition | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordedMimeTypeRef = useRef("video/webm");
  const startTimeRef = useRef<number>(0);

  const [state, setState] = useState<RecordingState>("idle");
  const [isHydrating, setIsHydrating] = useState(true);
  const [transferError, setTransferError] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [includeFace, setIncludeFace] = useState(false);
  const [faceCorner, setFaceCorner] = useState<FaceBubbleCorner>("bottom-right");
  const [hasLivePreview, setHasLivePreview] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordingTitle, setRecordingTitle] = useState("");
  const [duration, setDuration] = useState(0);
  const [timer, setTimer] = useState("0:00");
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const revokePreviewUrl = useCallback(() => {
    if (!previewUrlRef.current) return;
    URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
  }, []);

  useEffect(() => {
    let active = true;

    const applyPendingRecording = (pending: PendingUpload) => {
      setRecordedBlob(pending.blob);
      if (typeof pending.duration === "number" && Number.isFinite(pending.duration)) {
        setDuration(Math.floor(pending.duration));
      }
      if (pending.title) {
        setRecordingTitle(pending.title);
      }
      setState("stopped");
    };

    void (async () => {
      try {
        const waitingForExtension = isExtensionTransferPending();
        if (!waitingForExtension) {
          const pending = await getPendingUpload();
          if (!active) return;
          if (isValidPendingRecording(pending)) {
            applyPendingRecording(pending);
          }
          return;
        }

        // Keep loading while the content script is still writing the clip.
        // Hydrating to idle here would show Start Recording, and that path
        // clears IndexedDB.
        const deadline = Date.now() + EXTENSION_TRANSFER_TIMEOUT_MS;
        while (active && Date.now() < deadline) {
          const pending = await getPendingUpload();
          if (!active) return;
          if (isValidPendingRecording(pending)) {
            applyPendingRecording(pending);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, EXTENSION_TRANSFER_POLL_MS));
        }

        if (!active) return;
        const pending = await getPendingUpload();
        if (!active) return;
        if (isValidPendingRecording(pending)) {
          applyPendingRecording(pending);
          return;
        }
        setTransferError(true);
      } catch (error) {
        console.error("Unable to load pending recording:", error);
        if (active && isExtensionTransferPending()) {
          setTransferError(true);
        }
      } finally {
        if (active) setIsHydrating(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (isHydrating || state !== "stopped" || !recordedBlob?.size) return;
    const video = videoRef.current;
    if (!video) return;

    const url = URL.createObjectURL(recordedBlob);
    previewUrlRef.current = url;
    video.srcObject = null;
    video.src = url;

    return () => {
      if (video.src === url || video.getAttribute("src") === url) {
        video.removeAttribute("src");
      }
      URL.revokeObjectURL(url);
      if (previewUrlRef.current === url) {
        previewUrlRef.current = null;
      }
    };
  }, [isHydrating, state, recordedBlob]);

  const updateTimer = useCallback(() => {
    const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
    setDuration(elapsed);
    const m = Math.floor(elapsed / 60);
    const s = elapsed % 60;
    setTimer(`${m}:${s.toString().padStart(2, "0")}`);
  }, []);

  const stopComposition = useCallback(() => {
    compositionRef.current?.stop();
    compositionRef.current = null;
    setHasLivePreview(false);
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startRecording = async () => {
    if (isHydrating || transferError) return;
    let composition: RecordingComposition | null = null;
    try {
      await clearPendingUpload();

      composition = await createRecordingComposition({
        includeFace,
        faceCorner,
      });
      compositionRef.current = composition;
      setHasLivePreview(true);

      if (composition.faceFallbackToScreenOnly) {
        toast.message("Camera unavailable", {
          description: "Continuing with screen only.",
        });
      }

      // Tab capture only records the chosen tab; switching tabs will not appear.
      // Prefer "Entire Screen" or a window when demoing across tabs.
      if (composition.displaySurface === "browser") {
        toast.message("Tab capture selected", {
          description:
            "Only this browser tab is recorded. Choose Entire Screen or Window to capture tab switches.",
        });
      }

      if (videoRef.current) {
        videoRef.current.srcObject = composition.recordStream;
        void videoRef.current.play().catch(() => undefined);
      }

      const videoTrack = composition.displayStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
            mediaRecorderRef.current.stop();
          } else {
            stopComposition();
            setState("idle");
            setCountdown(null);
          }
        };
      }

      setCountdown(3);
      for (let i = 3; i > 0; i--) {
        if (!composition.displayStream.active) {
          setCountdown(null);
          stopComposition();
          return;
        }
        setCountdown(i);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      setCountdown(null);

      if (!composition.displayStream.active) {
        stopComposition();
        return;
      }

      const recorderOptions = buildMediaRecorderOptions(composition.recordStream);
      recordedMimeTypeRef.current = recorderOptions.mimeType || "video/webm";
      const mediaRecorder = new MediaRecorder(composition.recordStream, recorderOptions);

      chunksRef.current = [];
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: recordedMimeTypeRef.current,
        });
        setRecordedBlob(blob);
        stopComposition();
        setState("stopped");
        if (timerRef.current) clearInterval(timerRef.current);
      };

      mediaRecorderRef.current = mediaRecorder;
      mediaRecorder.start(1000);
      setRecordingTitle(createDefaultRecordingTitle());
      startTimeRef.current = Date.now();
      timerRef.current = setInterval(updateTimer, 1000);
      setState("recording");
    } catch (err) {
      mediaRecorderRef.current = null;
      setCountdown(null);
      stopComposition();
      if (composition && compositionRef.current !== composition) {
        composition.stop();
      }
      if (!(err instanceof DOMException && err.name === "NotAllowedError")) {
        toast.error("Error", {
          description: "Failed to start recording",
        });
      }
    }
  };

  const pauseRecording = () => {
    mediaRecorderRef.current?.pause();
    if (timerRef.current) clearInterval(timerRef.current);
    setState("paused");
  };

  const resumeRecording = () => {
    mediaRecorderRef.current?.resume();
    startTimeRef.current = Date.now() - duration * 1000;
    timerRef.current = setInterval(updateTimer, 1000);
    setState("recording");
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
    // Tracks are stopped in mediaRecorder.onstop via stopComposition.
    // Stop display/camera early so the browser share chrome dismisses promptly.
    compositionRef.current?.displayStream.getTracks().forEach((track) => track.stop());
    compositionRef.current?.cameraStream?.getTracks().forEach((track) => track.stop());
  };

  const resetRecording = async () => {
    try {
      await clearPendingUpload();
    } catch (err) {
      toast.error("Error", {
        description: err instanceof Error ? err.message : "Failed to clear the recording",
      });
      return;
    }
    if (videoRef.current) {
      videoRef.current.src = "";
      videoRef.current.srcObject = null;
    }
    revokePreviewUrl();
    setRecordedBlob(null);
    setState("idle");
    setDuration(0);
    setTimer("0:00");
  };

  const downloadRecording = () => {
    if (!recordedBlob?.size) return;
    const url = URL.createObjectURL(recordedBlob);
    const link = document.createElement("a");
    link.href = url;
    link.download = formatVideoDownloadFilename(recordingTitle, "webm");
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const saveRecording = async () => {
    if (!recordedBlob) return;
    try {
      setIsRedirecting(true);
      await savePendingUpload({
        blob: recordedBlob,
        duration,
        title: recordingTitle,
      });
      setIsRedirecting(false);
      router.push("/upload");
    } catch (err) {
      setIsRedirecting(false);
      if (err instanceof Error) {
        toast.error("Error", {
          description: err.message,
        });
      }
    }
  };

  const settingsDisabled = state !== "idle";

  if (isHydrating) {
    return (
      <div className="container max-w-4xl py-8 px-6 mx-auto">
        <h1 className="text-3xl font-display font-bold text-foreground mb-8">Screen Recorder</h1>
        <p className="text-center text-muted-foreground">Loading recording…</p>
      </div>
    );
  }

  if (transferError) {
    return (
      <div className="container max-w-4xl py-8 px-6 mx-auto">
        <h1 className="text-3xl font-display font-bold text-foreground mb-8">Screen Recorder</h1>
        <Alert variant="destructive" className="my-4">
          <AlertCircleIcon className="h-4 w-4" />
          <AlertTitle>Could not load the extension recording</AlertTitle>
          <AlertDescription>
            The clip did not arrive from the extension. Open the recorder again, or start a new
            recording from the extension.
          </AlertDescription>
        </Alert>
        <div className="mt-6 flex justify-center">
          <Button
            size="lg"
            className="rounded-full"
            onClick={() => window.location.assign("/record")}
          >
            Go to recording
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="container max-w-4xl py-8 px-6 mx-auto">
      {countdown !== null && (
        <div className="fixed inset-0 z-9999 flex items-center justify-center bg-black/80">
          <div className="text-white text-[10rem] font-bold animate-pulse">{countdown}</div>
        </div>
      )}
      <h1 className="text-3xl font-display font-bold text-foreground mb-8">Screen Recorder</h1>
      <section className="lg:hidden">
        <Alert className="my-4">
          <AlertCircleIcon className="h-4 w-4" />
          <AlertTitle>Desktop Required</AlertTitle>
          <AlertDescription>
            Screen recording is optimized for desktop devices. Please switch to a computer to use
            this feature.
          </AlertDescription>
        </Alert>
      </section>
      <section className="hidden lg:block">
        <Card className="shadow-card border-border overflow-hidden mb-6">
          <div className="aspect-video bg-foreground/5 relative">
            <video
              ref={videoRef}
              autoPlay
              muted={state === "recording" || state === "paused" || state === "idle"}
              controls={state === "stopped"}
              controlsList="nodownload"
              className="w-full h-full object-contain"
            />
            {state === "idle" && !hasLivePreview && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 pointer-events-none">
                <div className="p-6 rounded-full bg-muted">
                  <Monitor className="h-16 w-16 text-muted-foreground" />
                </div>
                <p className="text-muted-foreground font-medium text-center px-6">
                  Choose face settings, then start recording to capture your screen
                  {includeFace ? " with your camera" : ""}
                </p>
              </div>
            )}
            {state === "recording" && (
              <div className="absolute top-4 left-4 flex items-center gap-2 px-3 py-1.5 rounded-full bg-destructive text-destructive-foreground text-sm font-medium">
                <Circle className="h-3 w-3 fill-current recording-pulse" />
                REC {timer}
              </div>
            )}
            {state === "paused" && (
              <div className="absolute top-4 left-4 flex items-center gap-2 px-3 py-1.5 rounded-full bg-muted text-muted-foreground text-sm font-medium">
                <Pause className="h-3 w-3" />
                PAUSED {timer}
              </div>
            )}
          </div>
        </Card>

        <div className="mb-6 flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-full bg-muted p-2">
              <Video className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="include-face" className="text-base">
                Include face camera
              </Label>
              <p className="text-sm text-muted-foreground">
                Adds a circular webcam bubble on your screen recording.
              </p>
            </div>
            <Switch
              id="include-face"
              checked={includeFace}
              disabled={settingsDisabled}
              onCheckedChange={setIncludeFace}
              className="ml-auto sm:ml-2 data-checked:bg-sky-100 cursor-pointer"
            />
          </div>
          <div className="flex min-w-48 flex-col gap-2">
            <Label htmlFor="face-corner">Face position</Label>
            <Select
              value={faceCorner}
              onValueChange={(value) => setFaceCorner(value as FaceBubbleCorner)}
              disabled={settingsDisabled || !includeFace}
            >
              <SelectTrigger id="face-corner" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FACE_BUBBLE_CORNERS.map((corner) => (
                  <SelectItem key={corner} value={corner}>
                    {CORNER_LABELS[corner]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 mb-6">
          {state === "idle" && (
            <Button
              onClick={startRecording}
              size="lg"
              className="bg-sky-100 hover:bg-sky-100/80 gap-2 py-6 px-4 rounded-full shadow-elegant"
            >
              <Circle className="h-5 w-5" />
              Start Recording
            </Button>
          )}
          {state === "recording" && (
            <>
              <Button onClick={pauseRecording} variant="outline" size="lg" className="gap-2">
                <Pause className="h-5 w-5" />
                Pause
              </Button>
              <Button onClick={stopRecording} variant="destructive" size="lg" className="gap-2">
                <Square className="h-5 w-5" />
                Stop
              </Button>
            </>
          )}
          {state === "paused" && (
            <>
              <Button
                onClick={resumeRecording}
                size="lg"
                className="gradient-primary text-primary-foreground gap-2"
              >
                <Play className="h-5 w-5" />
                Resume
              </Button>
              <Button onClick={stopRecording} variant="destructive" size="lg" className="gap-2">
                <Square className="h-5 w-5" />
                Stop
              </Button>
            </>
          )}
          {state === "stopped" && (
            <>
              <Button
                onClick={resetRecording}
                variant="outline"
                size="lg"
                className="gap-2 px-4 py-6 rounded-full cursor-pointer"
              >
                <Circle className="h-5 w-5" />
                New Recording
              </Button>
            </>
          )}
          {state === "stopped" && (
            <>
              <Button
                onClick={downloadRecording}
                disabled={!recordedBlob?.size}
                variant="outline"
                size="lg"
                className="gap-2 px-4 py-6 rounded-full cursor-pointer"
              >
                <Download className="h-5 w-5" />
                Download
              </Button>
              <Button
                onClick={saveRecording}
                disabled={isRedirecting}
                size="lg"
                className="px-4 py-6 rounded-full bg-sky-100 hover:bg-sky-100/80 cursor-pointer gap-2 shadow-elegant"
              >
                <Save className="h-5 w-5" />
                {isRedirecting ? "Saving..." : "Save"}
              </Button>
            </>
          )}
        </div>
        {state === "stopped" && (
          <p className="mb-6 text-center text-sm text-muted-foreground">
            Download the original WebM now, or save and process your recording for a seekable MP4.
          </p>
        )}
      </section>
    </div>
  );
}
