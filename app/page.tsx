"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ChangeEvent,
} from "react";
import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";

type Status =
  | "idle"
  | "loading-core"
  | "ready"
  | "converting"
  | "done"
  | "error";

const CORE_BASE = "https://unpkg.com/@ffmpeg/core-mt@0.12.9/dist/umd";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unit]}`;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const totalSeconds = Math.round(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export default function Home() {
  const ffmpegRef = useRef<FFmpeg | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [outputName, setOutputName] = useState<string>("");
  const [outputSize, setOutputSize] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const startedAtRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (outputUrl) URL.revokeObjectURL(outputUrl);
    };
  }, [outputUrl]);

  useEffect(() => {
    if (status !== "converting") return;
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 250);
    return () => window.clearInterval(id);
  }, [status]);

  const loadFFmpeg = useCallback(async () => {
    if (ffmpegRef.current) return ffmpegRef.current;
    setStatus("loading-core");
    const ffmpeg = new FFmpeg();
    ffmpeg.on("progress", ({ progress: p }) => {
      const clamped = Math.min(Math.max(p, 0), 1);
      if (clamped > 0) setProgress(clamped);
    });
    const [coreURL, wasmURL, workerURL] = await Promise.all([
      toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
      toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
      toBlobURL(`${CORE_BASE}/ffmpeg-core.worker.js`, "text/javascript"),
    ]);
    await ffmpeg.load({ coreURL, wasmURL, workerURL });
    ffmpegRef.current = ffmpeg;
    setStatus("ready");
    return ffmpeg;
  }, []);

  const acceptFile = useCallback((picked: File | null | undefined) => {
    if (!picked) return;
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    setFile(picked);
    setOutputUrl(null);
    setOutputName("");
    setOutputSize(0);
    setProgress(0);
    setError(null);
    setElapsedMs(0);
    setStatus((prev) => (prev === "loading-core" ? prev : "ready"));
  }, [outputUrl]);

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    acceptFile(e.target.files?.[0]);
    e.target.value = "";
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    acceptFile(e.dataTransfer.files?.[0]);
  };

  const onDragOver = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const onDragLeave = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const convert = useCallback(async () => {
    if (!file) return;
    setError(null);
    setOutputUrl(null);
    setOutputSize(0);
    setProgress(0);
    setElapsedMs(0);
    startedAtRef.current = Date.now();
    try {
      const ffmpeg = await loadFFmpeg();
      setStatus("converting");
      startedAtRef.current = Date.now();
      const ext = file.name.match(/\.[^.]+$/)?.[0] ?? ".mp4";
      const inputName = `input${ext}`;
      const baseName = file.name.replace(/\.[^.]+$/, "") || "audio";
      const outName = `${baseName}.mp3`;

      await ffmpeg.writeFile(inputName, await fetchFile(file));
      const code = await ffmpeg.exec([
        "-i", inputName,
        "-vn",
        "-c:a", "libmp3lame",
        "-q:a", "2",
        outName,
      ]);
      if (code !== 0) {
        throw new Error(`FFmpeg exited with code ${code}`);
      }
      const data = (await ffmpeg.readFile(outName)) as Uint8Array;
      const blob = new Blob([data.buffer as ArrayBuffer], { type: "audio/mpeg" });
      const url = URL.createObjectURL(blob);
      setOutputUrl(url);
      setOutputName(outName);
      setOutputSize(blob.size);
      setProgress(1);
      setStatus("done");
      try { await ffmpeg.deleteFile(inputName); } catch {}
      try { await ffmpeg.deleteFile(outName); } catch {}
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, [file, loadFFmpeg]);

  const reset = () => {
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    setFile(null);
    setOutputUrl(null);
    setOutputName("");
    setOutputSize(0);
    setProgress(0);
    setError(null);
    setElapsedMs(0);
    setStatus(ffmpegRef.current ? "ready" : "idle");
  };

  const isBusy = status === "loading-core" || status === "converting";
  const showProgress = status === "converting" || status === "loading-core";
  const percent = Math.round(progress * 100);
  const indeterminate =
    status === "loading-core" || (status === "converting" && progress <= 0);

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-12">
      <main className="w-full max-w-xl">
        <header className="mb-8 flex items-baseline justify-between">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            mp4 → mp3
          </h1>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            in-browser · no upload
          </span>
        </header>

        {!file && (
          <label
            htmlFor="file-input"
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            className={[
              "flex aspect-[2/1] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-colors",
              isDragging
                ? "border-zinc-900 bg-zinc-100 dark:border-zinc-100 dark:bg-zinc-900"
                : "border-zinc-300 bg-white hover:border-zinc-400 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:hover:border-zinc-500 dark:hover:bg-zinc-900",
            ].join(" ")}
          >
            <svg
              className="mb-3 h-8 w-8 text-zinc-400 dark:text-zinc-500"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M12 16V4" />
              <path d="m6 10 6-6 6 6" />
              <path d="M4 20h16" />
            </svg>
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
              파일을 끌어다 놓거나 클릭해서 선택
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              mp4, mov, mkv, webm 등 모든 영상
            </p>
            <input
              id="file-input"
              type="file"
              accept="video/*,audio/*"
              className="sr-only"
              onChange={onPick}
            />
          </label>
        )}

        {file && (
          <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p
                  className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100"
                  title={file.name}
                >
                  {file.name}
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {formatBytes(file.size)}
                </p>
              </div>
              {!isBusy && (
                <button
                  type="button"
                  onClick={reset}
                  className="text-xs text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  다른 파일
                </button>
              )}
            </div>

            {showProgress && (
              <div className="mt-5">
                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                  {indeterminate ? (
                    <span className="indeterminate-bar" />
                  ) : (
                    <div
                      className="h-full bg-zinc-900 transition-[width] duration-150 ease-out dark:bg-zinc-100"
                      style={{ width: `${Math.max(percent, 2)}%` }}
                    />
                  )}
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                  <span>
                    {status === "loading-core"
                      ? "변환 엔진 다운로드 중…"
                      : indeterminate
                        ? "분석 중…"
                        : `변환 중 · ${percent}%`}
                  </span>
                  {status === "converting" && (
                    <span className="tabular-nums">
                      {formatDuration(elapsedMs)}
                    </span>
                  )}
                </div>
              </div>
            )}

            {status === "done" && outputUrl && (
              <div className="mt-5 space-y-3">
                <audio
                  src={outputUrl}
                  controls
                  preload="metadata"
                  className="w-full"
                />
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                    {outputName} · {formatBytes(outputSize)} ·{" "}
                    {formatDuration(elapsedMs)}
                  </span>
                  <a
                    href={outputUrl}
                    download={outputName}
                    className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
                  >
                    <svg
                      className="h-3.5 w-3.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden
                    >
                      <path d="M12 4v12" />
                      <path d="m6 14 6 6 6-6" />
                      <path d="M4 20h16" />
                    </svg>
                    다운로드
                  </a>
                </div>
              </div>
            )}

            {error && (
              <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {error}
              </p>
            )}

            {status !== "done" && status !== "converting" && status !== "loading-core" && (
              <button
                type="button"
                onClick={convert}
                disabled={!file}
                className="mt-5 w-full rounded-full bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
              >
                MP3로 변환
              </button>
            )}
          </section>
        )}

        <p className="mt-6 text-center text-[11px] text-zinc-400 dark:text-zinc-600">
          파일은 브라우저 안에서만 처리되며 어디에도 업로드되지 않습니다.
        </p>
      </main>
    </div>
  );
}
