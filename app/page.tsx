"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin from "wavesurfer.js/dist/plugins/regions.esm.js";
import { baseName, parseManifest } from "./task-manifest";
import { localized, type Locale, UI_COPY } from "./ui-copy";

type BuiltInEntityType =
  | "person"
  | "birthday"
  | "address"
  | "phone"
  | "policy_number"
  | "amount"
  | "insurance_company";

type EntityType = string;

type EntityOption = {
  value: EntityType;
  label: string;
  labelJa?: string;
  short: string;
  shortJa?: string;
  color: string;
  tint: string;
  isCustom?: boolean;
};

type TextSelection = {
  start: number;
  end: number;
  text: string;
};

type Segment = TextSelection & {
  id: string;
  startMs: number;
  endMs: number;
  entityType: EntityType;
  entityLabel?: string;
};

type TaskStatus = "pending" | "in_progress" | "completed";

type AnnotationTask = {
  id: string;
  audioName: string;
  audioUrl: string;
  referenceText: string;
  segments: Segment[];
  durationMs: number;
  status: TaskStatus;
};

type ReviewedImportTask = Pick<
  AnnotationTask,
  "id" | "audioName" | "referenceText" | "segments" | "durationMs" | "status"
>;

type Region = ReturnType<
  ReturnType<typeof RegionsPlugin.create>["getRegions"]
>[number];

const DEMO_TASK_ID = "JP_0001";
const DEPLOY_BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const DEMO_AUDIO = `${DEPLOY_BASE_PATH}/demo.wav`;
const DEMO_TEXT =
  "お客様の田中太郎様、ご登録住所は東京都新宿区西新宿一丁目です。保険証券番号はAB123456、お電話番号は090-1234-5678です。";
const SNAP_GRID_SECONDS = 0.05;
const MIN_REGION_SECONDS = 0.05;
const CUSTOM_ENTITY_STORAGE_KEY = "kotoba-align:custom-entity-types";
const LANGUAGE_STORAGE_KEY = "kotoba-align:language";

const BUILT_IN_ENTITY_OPTIONS: Array<
  EntityOption & { value: BuiltInEntityType }
> = [
  {
    value: "person",
    label: "人名",
    labelJa: "人名",
    short: "人",
    shortJa: "人",
    color: "#ed684f",
    tint: "rgba(237, 104, 79, 0.22)",
  },
  {
    value: "birthday",
    label: "生日",
    labelJa: "生年月日",
    short: "生",
    shortJa: "生",
    color: "#3d7db5",
    tint: "rgba(61, 125, 181, 0.22)",
  },
  {
    value: "address",
    label: "地址",
    labelJa: "住所",
    short: "址",
    shortJa: "住",
    color: "#2f8f83",
    tint: "rgba(47, 143, 131, 0.22)",
  },
  {
    value: "phone",
    label: "电话",
    labelJa: "電話番号",
    short: "话",
    shortJa: "電",
    color: "#d9992b",
    tint: "rgba(217, 153, 43, 0.24)",
  },
  {
    value: "policy_number",
    label: "保单号",
    labelJa: "保険証券番号",
    short: "单",
    shortJa: "証",
    color: "#7b67c7",
    tint: "rgba(123, 103, 199, 0.22)",
  },
  {
    value: "amount",
    label: "金额",
    labelJa: "金額",
    short: "额",
    shortJa: "金",
    color: "#b56f2f",
    tint: "rgba(181, 111, 47, 0.22)",
  },
  {
    value: "insurance_company",
    label: "保险公司名",
    labelJa: "保険会社名",
    short: "司",
    shortJa: "保",
    color: "#39759b",
    tint: "rgba(57, 117, 155, 0.22)",
  },
];

const BUILT_IN_ENTITY_TYPE_SET = new Set(
  BUILT_IN_ENTITY_OPTIONS.map((option) => option.value),
);

const CUSTOM_ENTITY_STYLES = [
  { color: "#9b5d86", tint: "rgba(155, 93, 134, 0.22)" },
  { color: "#487e64", tint: "rgba(72, 126, 100, 0.22)" },
  { color: "#9a6541", tint: "rgba(154, 101, 65, 0.22)" },
  { color: "#536da8", tint: "rgba(83, 109, 168, 0.22)" },
  { color: "#8d7540", tint: "rgba(141, 117, 64, 0.22)" },
];

const FALLBACK_ENTITY_OPTION: EntityOption = {
  value: "custom_unknown",
  label: "自定义类型",
  labelJa: "カスタム種別",
  short: "自",
  shortJa: "カ",
  color: "#6d7774",
  tint: "rgba(109, 119, 116, 0.2)",
  isCustom: true,
};

function entityDisplayLabel(option: EntityOption, locale: Locale) {
  return locale === "ja" ? option.labelJa ?? option.label : option.label;
}

function entityDisplayShort(option: EntityOption, locale: Locale) {
  return locale === "ja" ? option.shortJa ?? option.short : option.short;
}

function formatTime(milliseconds: number) {
  const totalSeconds = milliseconds / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${seconds
    .toFixed(3)
    .padStart(6, "0")}`;
}

function getTextSelection(
  container: HTMLDivElement,
): TextSelection | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }

  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) {
    return null;
  }

  const before = document.createRange();
  before.selectNodeContents(container);
  before.setEnd(range.startContainer, range.startOffset);

  const start = before.toString().length;
  const text = range.toString();
  if (!text.trim()) return null;

  return { start, end: start + text.length, text };
}

function validSegments(value: unknown): Segment[] {
  if (!Array.isArray(value)) return [];
  return value.filter((candidate): candidate is Segment => {
    if (!candidate || typeof candidate !== "object") return false;
    const segment = candidate as Partial<Segment>;
    return (
      typeof segment.id === "string" &&
      typeof segment.start === "number" &&
      typeof segment.end === "number" &&
      typeof segment.text === "string" &&
      typeof segment.startMs === "number" &&
      typeof segment.endMs === "number" &&
      typeof segment.entityType === "string" &&
      segment.entityType.trim().length > 0 &&
      segment.entityType.length <= 100
    );
  });
}

function validCustomEntityOptions(value: unknown): EntityOption[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((candidate): candidate is EntityOption => {
      if (!candidate || typeof candidate !== "object") return false;
      const option = candidate as Partial<EntityOption>;
      return (
        typeof option.value === "string" &&
        option.value.startsWith("custom_") &&
        typeof option.label === "string" &&
        option.label.trim().length > 0 &&
        typeof option.short === "string" &&
        typeof option.color === "string" &&
        typeof option.tint === "string"
      );
    })
    .slice(0, 20)
    .map((option) => ({ ...option, isCustom: true }));
}

function parseLocaleText(
  locale: Locale,
  zhText: string,
  jaText: string,
) {
  return locale === "ja" ? jaText : zhText;
}

function toTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === "string") {
    const normalized = value.trim();
    if (!normalized) return null;
    const num = Number(normalized);
    return Number.isFinite(num) ? Math.round(num) : null;
  }
  return null;
}

function parseAnnotationSegments(
  rawSegments: unknown,
  taskId: string,
  referenceText: string,
  locale: Locale,
): Segment[] {
  if (!Array.isArray(rawSegments)) return [];
  return rawSegments.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new Error(
        parseLocaleText(
          locale,
          `任务 ${taskId} 的第 ${index + 1} 条标注不是对象。`,
          `タスク ${taskId} の${index + 1}件目アノテーションがオブジェクトではありません。`,
        ),
      );
    }

    const candidate = item as Record<string, unknown>;
    const entityType = toTrimmedString(
      candidate.entity_type ??
        candidate.entityType ??
        candidate.type ??
        "",
    );
    if (!entityType) {
      throw new Error(
        parseLocaleText(
          locale,
          `任务 ${taskId} 的第 ${index + 1} 条标注缺少 entity_type。`,
          `タスク ${taskId} の${index + 1}件目アノテーションに entity_type がありません。`,
        ),
      );
    }

    const startMs = toFiniteNumber(
      candidate.start_ms ??
        candidate.startMs ??
        candidate.start ??
        candidate["start_time"] ??
        0,
    );
    const endMs = toFiniteNumber(
      candidate.end_ms ??
        candidate.endMs ??
        candidate.end ??
        candidate["end_time"] ??
        0,
    );
    if (startMs === null || endMs === null) {
      throw new Error(
        parseLocaleText(
          locale,
          `任务 ${taskId} 的第 ${index + 1} 条标注缺少时间边界。`,
          `タスク ${taskId} の${index + 1}件目アノテーションに時間境界がありません。`,
        ),
      );
    }
    if (endMs <= startMs) {
      throw new Error(
        parseLocaleText(
          locale,
          `任务 ${taskId} 的第 ${index + 1} 条标注时间范围不合法。`,
          `タスク ${taskId} の${index + 1}件目アノテーションの時間範囲が不正です。`,
        ),
      );
    }

    let textStart = toFiniteNumber(
      candidate.text_start ??
        candidate.textStart ??
        candidate.textStartIndex ??
        candidate.start_char ??
        candidate.start_position ??
        candidate.startPos ??
        null,
    );
    let textEnd = toFiniteNumber(
      candidate.text_end ??
        candidate.textEnd ??
        candidate.textEndIndex ??
        candidate.end_char ??
        candidate.end_position ??
        candidate.endPos ??
        null,
    );
    const rawText = toTrimmedString(
      candidate.text ??
        candidate.segment ??
        candidate.surface ??
        "",
    );

    if (textStart === null || textEnd === null) {
      if (!rawText) {
        throw new Error(
          parseLocaleText(
            locale,
            `任务 ${taskId} 的第 ${index + 1} 条标注缺少文本及文本位置。`,
            `タスク ${taskId} の${index + 1}件目アノテーションにテキストとテキスト位置がありません。`,
          ),
        );
      }
      const located = referenceText.indexOf(rawText);
      if (located < 0) {
        throw new Error(
          parseLocaleText(
            locale,
            `任务 ${taskId} 的第 ${index + 1} 条标注文本未在参考文本中找到：${rawText}`,
            `タスク ${taskId} の${index + 1}件目アノテーションの文字列が参照テキスト内に見つかりません：${rawText}`,
          ),
        );
      }
      textStart = located;
      textEnd = located + rawText.length;
    }

    if (textStart === null || textEnd === null || textEnd <= textStart) {
      throw new Error(
        parseLocaleText(
          locale,
          `任务 ${taskId} 的第 ${index + 1} 条标注文本边界不合法。`,
          `タスク ${taskId} の${index + 1}件目アノテーションの文字位置が不正です。`,
        ),
      );
    }
    const maxIndex = referenceText.length;
    if (textStart < 0 || textEnd > maxIndex) {
      throw new Error(
        parseLocaleText(
          locale,
          `任务 ${taskId} 的第 ${index + 1} 条标注文本超出参考文本长度。`,
          `タスク ${taskId} の${index + 1}件目アノテーションが参照テキスト長を超えています。`,
        ),
      );
    }

    const segmentText = rawText || referenceText.slice(textStart, textEnd);

    return {
      id: toTrimmedString(candidate.id) ?? `${taskId}_${String(index + 1).padStart(3, "0")}`,
      startMs,
      endMs,
      start: textStart,
      end: textEnd,
      text: segmentText,
      entityType,
      entityLabel: toTrimmedString(
        candidate.entity_label ??
          candidate.entityLabel ??
          candidate.label ??
          entityType,
      ) ?? undefined,
    };
  });
}

function parseReviewedAnnotationPayload(
  source: string,
  locale: Locale,
): ReviewedImportTask[] {
  const parsed = JSON.parse(source);
  const root =
    parsed && typeof parsed === "object" && "tasks" in parsed
      ? (parsed as { tasks?: unknown }).tasks
      : parsed && typeof parsed === "object" &&
            ("audio_id" in parsed || "audioId" in parsed || "id" in parsed)
          ? [parsed]
          : parsed;
  if (!Array.isArray(root)) {
    throw new Error(
      parseLocaleText(
        locale,
        "标注结果 JSON 必须是对象数组（任务数组或 { tasks: [...] }）。",
        "アノテーションJSONは配列、または { tasks: [...] } 形式である必要があります。",
      ),
    );
  }
  if (root.length === 0) {
    throw new Error(
      parseLocaleText(
        locale,
        "标注结果中没有可用任务。",
        "アノテーション結果に有効なタスクがありません。",
      ),
    );
  }

  return root.map((raw, index) => {
    if (!raw || typeof raw !== "object") {
      throw new Error(
        parseLocaleText(
          locale,
          `第 ${index + 1} 个任务不是对象。`,
          `${index + 1}件目タスクがオブジェクトではありません。`,
        ),
      );
    }
    const candidate = raw as Record<string, unknown>;
    const taskId =
      toTrimmedString(candidate.audio_id) ||
      toTrimmedString(candidate.id) ||
      toTrimmedString(candidate.task_id) ||
      toTrimmedString(candidate.taskId) ||
      `task_${String(index + 1).padStart(3, "0")}`;
    const audioName = toTrimmedString(
      candidate.audio_file ??
        candidate.audio ??
        candidate.audioFile ??
        candidate.audio_name ??
        `${taskId}.wav`,
    ) || `${taskId}.wav`;
    const referenceText = toTrimmedString(
      candidate.reference_text ??
        candidate.referenceText ??
        candidate.text ??
        candidate.transcript ??
        candidate.content ??
        "",
    );
    if (!referenceText) {
      throw new Error(
        parseLocaleText(
          locale,
          `任务 ${taskId} 缺少参考文本 reference_text。`,
          `タスク ${taskId} のreference_textが不足しています。`,
        ),
      );
    }

    const rawStatus =
      toTrimmedString(candidate.status)?.toLowerCase() as TaskStatus | null;
    const status: TaskStatus =
      rawStatus === "completed" || rawStatus === "in_progress" || rawStatus === "pending"
        ? rawStatus
        : "in_progress";

    const durationMs = toFiniteNumber(
      candidate.duration_ms ??
        candidate.durationMs ??
        candidate.duration ??
        0,
    );
    return {
      id: taskId,
      audioName,
      referenceText,
      segments: parseAnnotationSegments(
        candidate.segments,
        taskId,
        referenceText,
        locale,
      ),
      durationMs: durationMs ?? 0,
      status,
    };
  });
}

export default function Home() {
  const waveformContainerRef = useRef<HTMLDivElement>(null);
  const referenceRef = useRef<HTMLDivElement>(null);
  const waveRef = useRef<WaveSurfer | null>(null);
  const regionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(
    null,
  );
  const previousDraftRegionRef = useRef<Region | null>(null);
  const segmentsRef = useRef<Segment[]>([]);
  const objectUrlsRef = useRef(new Set<string>());
  const waveReadyRef = useRef(false);
  const zoomRef = useRef(48);
  const localeRef = useRef<Locale>("zh");
  const entityOptionsRef = useRef<EntityOption[]>(BUILT_IN_ENTITY_OPTIONS);

  const [tasks, setTasks] = useState<AnnotationTask[]>([
    {
      id: DEMO_TASK_ID,
      audioName: "demo.wav",
      audioUrl: DEMO_AUDIO,
      referenceText: DEMO_TEXT,
      segments: [],
      durationMs: 0,
      status: "in_progress",
    },
  ]);
  const [currentTaskIndex, setCurrentTaskIndex] = useState(0);
  const [locale, setLocale] = useState<Locale>("zh");
  const [taskId, setTaskId] = useState(DEMO_TASK_ID);
  const [referenceText, setReferenceText] = useState(DEMO_TEXT);
  const [referenceDraft, setReferenceDraft] = useState(DEMO_TEXT);
  const [isEditingReference, setIsEditingReference] = useState(false);
  const [audioUrl, setAudioUrl] = useState(DEMO_AUDIO);
  const [audioName, setAudioName] = useState("demo.wav");
  const [segments, setSegments] = useState<Segment[]>([]);
  const [activeRegionId, setActiveRegionId] = useState<string | null>(null);
  const [selectedText, setSelectedText] = useState<TextSelection | null>(null);
  const [entityType, setEntityType] = useState<EntityType>("person");
  const [customEntityOptions, setCustomEntityOptions] = useState<
    EntityOption[]
  >([]);
  const [customEntityName, setCustomEntityName] = useState("");
  const [isCustomEntityEditorOpen, setIsCustomEntityEditorOpen] =
    useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [zoom, setZoom] = useState(48);
  const [notice, setNotice] = useState(UI_COPY.zh.initialNotice);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [setupTaskId, setSetupTaskId] = useState(DEMO_TASK_ID);
  const [setupText, setSetupText] = useState(DEMO_TEXT);
  const [pendingAudio, setPendingAudio] = useState<File | null>(null);
  const [pendingManifest, setPendingManifest] = useState<File | null>(null);
  const [pendingBatchAudio, setPendingBatchAudio] = useState<File[]>([]);
  const [pendingReviewedJson, setPendingReviewedJson] = useState<File | null>(null);
  const [pendingReviewAudio, setPendingReviewAudio] = useState<File[]>([]);
  const [isImporting, setIsImporting] = useState(false);

  const copy = UI_COPY[locale];

  const entityOptions = useMemo(
    () => [...BUILT_IN_ENTITY_OPTIONS, ...customEntityOptions],
    [customEntityOptions],
  );

  const entityMap = useMemo(
    () =>
      Object.fromEntries(
        entityOptions.map((option) => [option.value, option]),
      ) as Record<string, EntityOption>,
    [entityOptions],
  );

  const entityOptionFor = useCallback(
    (value: EntityType) =>
      entityOptionsRef.current.find((option) => option.value === value) ??
      FALLBACK_ENTITY_OPTION,
    [],
  );

  const changeLocale = (nextLocale: Locale) => {
    localeRef.current = nextLocale;
    setLocale(nextLocale);
    setNotice(UI_COPY[nextLocale].initialNotice);
  };

  const activeSegment = useMemo(
    () => segments.find((segment) => segment.id === activeRegionId) ?? null,
    [activeRegionId, segments],
  );

  const completedTaskCount = useMemo(
    () => tasks.filter((task) => task.status === "completed").length,
    [tasks],
  );

  const activeRegion = useCallback(() => {
    return (
      regionsRef.current
        ?.getRegions()
        .find((region) => region.id === activeRegionId) ?? null
    );
  }, [activeRegionId]);

  const sortedSegments = useMemo(
    () => [...segments].sort((a, b) => a.startMs - b.startMs),
    [segments],
  );

  const annotatedCharacters = useMemo(() => {
    const covered = new Set<number>();
    for (const segment of segments) {
      for (let index = segment.start; index < segment.end; index += 1) {
        covered.add(index);
      }
    }
    return covered.size;
  }, [segments]);

  const annotatedDuration = useMemo(
    () =>
      segments.reduce(
        (total, segment) => total + segment.endMs - segment.startMs,
        0,
      ),
    [segments],
  );

  const conflicts = useMemo(() => {
    let timeOverlap = false;
    let textOverlap = false;
    for (let index = 0; index < sortedSegments.length; index += 1) {
      for (let other = index + 1; other < sortedSegments.length; other += 1) {
        const a = sortedSegments[index];
        const b = sortedSegments[other];
        if (a.startMs < b.endMs && b.startMs < a.endMs) timeOverlap = true;
        if (a.start < b.end && b.start < a.end) textOverlap = true;
      }
    }
    return { timeOverlap, textOverlap };
  }, [sortedSegments]);

  const snapRegionBoundaries = useCallback(
    (region: Region, side?: "start" | "end") => {
      const duration = waveRef.current?.getDuration() ?? 0;
      if (duration <= 0) return false;

      const others =
        regionsRef.current
          ?.getRegions()
          .filter((candidate) => candidate.id !== region.id) ?? [];
      const threshold = Math.min(
        0.12,
        Math.max(0.015, 10 / zoomRef.current),
      );
      const candidates = [
        0,
        duration,
        ...others.flatMap((candidate) => [candidate.start, candidate.end]),
      ];
      const nearestDelta = (value: number) => {
        const nearest = candidates.reduce(
          (best, candidate) =>
            Math.abs(candidate - value) < Math.abs(best)
              ? candidate - value
              : best,
          Number.POSITIVE_INFINITY,
        );
        return Math.abs(nearest) <= threshold
          ? nearest
          : Math.round(value / SNAP_GRID_SECONDS) *
              SNAP_GRID_SECONDS -
              value;
      };

      const original = segmentsRef.current.find(
        (segment) => segment.id === region.id,
      );
      let start = region.start;
      let end = region.end;

      if (side === "start") {
        start += nearestDelta(start);
      } else if (side === "end") {
        end += nearestDelta(end);
      } else {
        const startDelta = nearestDelta(start);
        const endDelta = nearestDelta(end);
        const delta =
          Math.abs(startDelta) <= Math.abs(endDelta)
            ? startDelta
            : endDelta;
        start += delta;
        end += delta;
      }

      if (original) {
        const originalStart = original.startMs / 1000;
        const originalEnd = original.endMs / 1000;
        const previousEnd = Math.max(
          0,
          ...others
            .filter((candidate) => candidate.end <= originalStart + 0.001)
            .map((candidate) => candidate.end),
        );
        const nextStart = Math.min(
          duration,
          ...others
            .filter((candidate) => candidate.start >= originalEnd - 0.001)
            .map((candidate) => candidate.start),
        );

        if (side === "start") {
          start = Math.max(previousEnd, start);
        } else if (side === "end") {
          end = Math.min(nextStart, end);
        } else {
          const length = end - start;
          start = Math.min(
            Math.max(previousEnd, start),
            Math.max(previousEnd, nextStart - length),
          );
          end = start + length;
        }
      }

      start = Math.max(0, Math.min(start, duration - MIN_REGION_SECONDS));
      end = Math.min(
        duration,
        Math.max(end, start + MIN_REGION_SECONDS),
      );
      const changed =
        Math.abs(start - region.start) > 0.0005 ||
        Math.abs(end - region.end) > 0.0005;
      if (changed) region.setOptions({ start, end });
      return changed;
    },
    [],
  );

  useEffect(() => {
    entityOptionsRef.current = entityOptions;
  }, [entityOptions]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const storedLocale = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (storedLocale === "ja" || storedLocale === "zh") {
        setLocale(storedLocale);
        setNotice(UI_COPY[storedLocale].initialNotice);
      }

      const storedEntityOptions = window.localStorage.getItem(
        CUSTOM_ENTITY_STORAGE_KEY,
      );
      if (storedEntityOptions) {
        try {
          setCustomEntityOptions(
            validCustomEntityOptions(JSON.parse(storedEntityOptions)),
          );
        } catch {
          window.localStorage.removeItem(CUSTOM_ENTITY_STORAGE_KEY);
        }
      }

      const stored = window.localStorage.getItem(
        `kotoba-align:${DEMO_TASK_ID}`,
      );
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as {
            referenceText?: string;
            segments?: Segment[];
          };
          if (parsed.referenceText) {
            setReferenceText(parsed.referenceText);
            setReferenceDraft(parsed.referenceText);
            setSetupText(parsed.referenceText);
          }
          setSegments(validSegments(parsed.segments));
        } catch {
          window.localStorage.removeItem(
            `kotoba-align:${DEMO_TASK_ID}`,
          );
        }
      }
      setHydrated(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    localeRef.current = locale;
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, locale);
    document.documentElement.lang = locale === "ja" ? "ja" : "zh-CN";
    document.title =
      locale === "ja"
        ? "Kotoba Align — 日本語音声区間アノテーション"
        : "Kotoba Align — 日语音频区间标注";
  }, [hydrated, locale]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      CUSTOM_ENTITY_STORAGE_KEY,
      JSON.stringify(customEntityOptions),
    );
  }, [customEntityOptions, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      `kotoba-align:${taskId}`,
      JSON.stringify({ referenceText, segments }),
    );
    const frame = window.requestAnimationFrame(() => {
      setSavedAt(
        new Intl.DateTimeFormat("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(new Date()),
      );
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hydrated, referenceText, segments, taskId]);

  useEffect(() => {
    if (!waveformContainerRef.current) return;

    const regions = RegionsPlugin.create();
    waveReadyRef.current = false;
    const wave = WaveSurfer.create({
      container: waveformContainerRef.current,
      url: audioUrl,
      height: 154,
      waveColor: "#b9c6c2",
      progressColor: "#203e3a",
      cursorColor: "#ed684f",
      cursorWidth: 2,
      barWidth: 2,
      barGap: 2,
      barRadius: 2,
      normalize: true,
      minPxPerSec: zoomRef.current,
      plugins: [regions],
    });

    waveRef.current = wave;
    regionsRef.current = regions;

    const stopDragSelection = regions.enableDragSelection({
      color: "rgba(237, 104, 79, 0.18)",
    });

    wave.on("ready", (duration) => {
      waveReadyRef.current = true;
      wave.zoom(zoomRef.current);
      setDurationMs(Math.round(duration * 1000));
      for (const segment of segmentsRef.current) {
        const style = entityOptionFor(segment.entityType);
        regions.addRegion({
          id: segment.id,
          start: segment.startMs / 1000,
          end: segment.endMs / 1000,
          color: style.tint,
          content: entityDisplayShort(style, localeRef.current),
          drag: true,
          resize: true,
        });
      }
    });

    wave.on("timeupdate", (time) => {
      setCurrentTimeMs(Math.round(time * 1000));
    });
    wave.on("play", () => setIsPlaying(true));
    wave.on("pause", () => setIsPlaying(false));
    wave.on("finish", () => setIsPlaying(false));

    regions.on("region-created", (region) => {
      if (segmentsRef.current.some((segment) => segment.id === region.id)) {
        return;
      }

      snapRegionBoundaries(region);

      if (
        previousDraftRegionRef.current &&
        previousDraftRegionRef.current.id !== region.id
      ) {
        previousDraftRegionRef.current.remove();
      }

      previousDraftRegionRef.current = region;
      setActiveRegionId(region.id);
      setSelectedText(null);
      setNotice(
        localized(
          localeRef.current,
          "音频区间已选择。现在划选对应的参考文本。",
          "音声区間を選択しました。対応する参照テキストを選択してください。",
        ),
      );
    });

    regions.on("region-clicked", (region, event) => {
      event.stopPropagation();
      setActiveRegionId(region.id);
      setNotice(
        segmentsRef.current.some((segment) => segment.id === region.id)
          ? localized(
              localeRef.current,
              "已选中现有标注。拖动边界可调整时间。",
              "既存のアノテーションを選択しました。境界をドラッグして時間を調整できます。",
            )
          : localized(
              localeRef.current,
              "已选中待绑定区间。请划选参考文本。",
              "未登録の区間を選択しました。参照テキストを選択してください。",
            ),
      );
    });

    regions.on("region-updated", (region, side) => {
      const snapped = snapRegionBoundaries(region, side);
      setSegments((current) =>
        current.map((segment) =>
          segment.id === region.id
            ? {
                ...segment,
                startMs: Math.round(region.start * 1000),
                endMs: Math.round(region.end * 1000),
              }
            : segment,
        ),
      );
      if (snapped) {
        setNotice(
          localized(
            localeRef.current,
            "边界已吸附到相邻标注或 50 ms 时间网格。",
            "境界を隣接アノテーションまたは50 msグリッドに吸着しました。",
          ),
        );
      }
    });

    regions.on("region-removed", (region) => {
      if (previousDraftRegionRef.current?.id === region.id) {
        previousDraftRegionRef.current = null;
      }
      setActiveRegionId((current) =>
        current === region.id ? null : current,
      );
    });

    return () => {
      stopDragSelection();
      wave.destroy();
      waveRef.current = null;
      regionsRef.current = null;
      previousDraftRegionRef.current = null;
      waveReadyRef.current = false;
    };
  }, [audioUrl, entityOptionFor, snapRegionBoundaries]);

  useEffect(() => {
    if (waveReadyRef.current) waveRef.current?.zoom(zoom);
  }, [zoom]);

  useEffect(() => {
    for (const region of regionsRef.current?.getRegions() ?? []) {
      const segment = segmentsRef.current.find(
        (candidate) => candidate.id === region.id,
      );
      if (!segment) continue;
      const style = entityOptionFor(segment.entityType);
      region.setOptions({
        content: entityDisplayShort(style, locale),
      });
    }
  }, [entityOptionFor, locale]);

  useEffect(() => {
    const container = waveformContainerRef.current;
    if (!container) return;

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const wave = waveRef.current;
      if (!wave || !waveReadyRef.current) return;

      const bounds = container.getBoundingClientRect();
      const pointerX = Math.max(
        0,
        Math.min(bounds.width, event.clientX - bounds.left),
      );
      const timeAtPointer =
        (wave.getScroll() + pointerX) / zoomRef.current;
      const nextZoom = Math.min(
        320,
        Math.max(24, zoomRef.current * Math.exp(-event.deltaY * 0.012)),
      );

      zoomRef.current = nextZoom;
      wave.zoom(nextZoom);
      wave.setScroll(timeAtPointer * nextZoom - pointerX);
      setZoom(nextZoom);
      setNotice(
        localized(
          localeRef.current,
          "已通过双指捏合缩放波形；缩放中心保持在指针附近。",
          "ピンチ操作で波形を拡大縮小しました。ポインター付近を中心に維持します。",
        ),
      );
    };

    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [audioUrl]);

  const selectReferenceText = () => {
    if (!referenceRef.current) return;
    const selection = getTextSelection(referenceRef.current);
    if (!selection) {
      setSelectedText(null);
      return;
    }
    setSelectedText(selection);
    setNotice(
      activeRegionId
        ? localized(
            locale,
            "文本已选择。确认实体类型后即可绑定。",
            "テキストを選択しました。エンティティ種別を確認して登録してください。",
          )
        : localized(
            locale,
            "文本已选择。接下来请在波形上拖出时间区间。",
            "テキストを選択しました。続いて波形上で時間区間をドラッグしてください。",
          ),
    );
  };

  const addCustomEntityType = () => {
    const label = customEntityName.trim().replace(/\s+/g, " ");
    if (!label) {
      setNotice(
        localized(
          locale,
          "请输入自定义实体类型名称。",
          "カスタムエンティティ種別名を入力してください。",
        ),
      );
      return;
    }
    if (label.length > 24) {
      setNotice(
        localized(
          locale,
          "自定义实体类型名称请控制在 24 个字符以内。",
          "カスタムエンティティ種別名は24文字以内にしてください。",
        ),
      );
      return;
    }

    const existing = entityOptions.find(
      (option) => option.label.toLocaleLowerCase() === label.toLocaleLowerCase(),
    );
    if (existing) {
      setEntityType(existing.value);
      setCustomEntityName("");
      setIsCustomEntityEditorOpen(false);
      setNotice(
        localized(
          locale,
          `“${entityDisplayLabel(existing, locale)}”已存在，已为你选中。`,
          `「${entityDisplayLabel(existing, locale)}」は登録済みのため、選択しました。`,
        ),
      );
      return;
    }
    if (customEntityOptions.length >= 20) {
      setNotice(
        localized(
          locale,
          "当前浏览器最多可保存 20 个自定义实体类型。",
          "このブラウザにはカスタムエンティティ種別を最大20件まで保存できます。",
        ),
      );
      return;
    }

    const style =
      CUSTOM_ENTITY_STYLES[
        customEntityOptions.length % CUSTOM_ENTITY_STYLES.length
      ];
    const value = `custom_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;
    const nextOption: EntityOption = {
      value,
      label,
      short: Array.from(label)[0] ?? "自",
      shortJa: Array.from(label)[0] ?? "カ",
      ...style,
      isCustom: true,
    };

    entityOptionsRef.current = [...entityOptionsRef.current, nextOption];
    setCustomEntityOptions((current) => [...current, nextOption]);
    setEntityType(value);
    setCustomEntityName("");
    setIsCustomEntityEditorOpen(false);
    setNotice(
      localized(
        locale,
        `已添加并选中自定义类型“${label}”。`,
        `カスタム種別「${label}」を追加して選択しました。`,
      ),
    );
  };

  const bindSelection = useCallback(() => {
    const region = activeRegion();
    if (!region || !selectedText) return;

    const startMs = Math.round(region.start * 1000);
    const endMs = Math.round(region.end * 1000);
    const otherSegments = segments.filter(
      (segment) => segment.id !== region.id,
    );

    const timeOverlap = otherSegments.some(
      (segment) => startMs < segment.endMs && segment.startMs < endMs,
    );
    const textOverlap = otherSegments.some(
      (segment) =>
        selectedText.start < segment.end &&
        segment.start < selectedText.end,
    );

    if (timeOverlap || textOverlap) {
      setNotice(
        timeOverlap && textOverlap
          ? localized(
              locale,
              "这个时间区间和文本范围都与现有标注重叠。",
              "時間区間とテキスト範囲の両方が既存のアノテーションと重複しています。",
            )
          : timeOverlap
            ? localized(
                locale,
                "这个时间区间与现有标注重叠，请调整边界。",
                "時間区間が既存のアノテーションと重複しています。境界を調整してください。",
              )
            : localized(
                locale,
                "这段文字已经被其他标注使用，请重新选择。",
                "このテキストは別のアノテーションで使用されています。選択し直してください。",
              ),
      );
      return;
    }

    const nextSegment: Segment = {
      id: region.id,
      startMs,
      endMs,
      ...selectedText,
      entityType,
      entityLabel: entityOptionFor(entityType).label,
    };

    setSegments((current) => {
      const exists = current.some((segment) => segment.id === region.id);
      return exists
        ? current.map((segment) =>
            segment.id === region.id ? nextSegment : segment,
          )
        : [...current, nextSegment];
    });

    const style = entityOptionFor(entityType);
    region.setOptions({
      color: style.tint,
      content: entityDisplayShort(style, locale),
    });
    previousDraftRegionRef.current = null;
    setSelectedText(null);
    window.getSelection()?.removeAllRanges();
    setNotice(
      activeSegment
        ? localized(
            locale,
            "标注已更新并保存到本机草稿。",
            "アノテーションを更新し、ローカル下書きに保存しました。",
          )
        : localized(
            locale,
            "标注已绑定并保存。继续拖选下一个音频区间。",
            "アノテーションを登録して保存しました。次の音声区間を選択してください。",
          ),
    );
  }, [
    activeRegion,
    activeSegment,
    entityOptionFor,
    entityType,
    locale,
    segments,
    selectedText,
  ]);

  const deleteSegment = useCallback((segmentId: string) => {
    regionsRef.current
      ?.getRegions()
      .find((region) => region.id === segmentId)
      ?.remove();
    setSegments((current) =>
      current.filter((segment) => segment.id !== segmentId),
    );
    setNotice(
      localized(locale, "标注已删除。", "アノテーションを削除しました。"),
    );
  }, [locale]);

  const changeEntityType = (
    segmentId: string,
    nextType: EntityType,
  ) => {
    setSegments((current) =>
      current.map((segment) =>
        segment.id === segmentId
          ? {
              ...segment,
              entityType: nextType,
              entityLabel: entityOptionFor(nextType).label,
            }
          : segment,
      ),
    );
    const style = entityOptionFor(nextType);
    regionsRef.current
      ?.getRegions()
      .find((region) => region.id === segmentId)
      ?.setOptions({
        color: style.tint,
        content: entityDisplayShort(style, locale),
      });
  };

  const selectSegment = (segment: Segment) => {
    setActiveRegionId(segment.id);
    setEntityType(segment.entityType);
    const region = regionsRef.current
      ?.getRegions()
      .find((candidate) => candidate.id === segment.id);
    if (region) {
      waveRef.current?.setTime(region.start);
    }
    setNotice(
      localized(
        locale,
        "已选中标注。可拖动波形边界或重新划选文本后更新。",
        "アノテーションを選択しました。波形境界またはテキスト選択を変更して更新できます。",
      ),
    );
  };

  const snapshotCurrentTask = (
    status = tasks[currentTaskIndex]?.status ?? "in_progress",
  ): AnnotationTask => ({
    id: taskId,
    audioName,
    audioUrl,
    referenceText,
    segments,
    durationMs,
    status,
  });

  const mergedTasks = (status?: TaskStatus) =>
    tasks.map((task, index) =>
      index === currentTaskIndex ? snapshotCurrentTask(status) : task,
    );

  const loadTask = (task: AnnotationTask, index: number) => {
    waveRef.current?.pause();
    segmentsRef.current = task.segments;
    setCurrentTaskIndex(index);
    setTaskId(task.id);
    setAudioName(task.audioName);
    setAudioUrl(task.audioUrl);
    setReferenceText(task.referenceText);
    setReferenceDraft(task.referenceText);
    setIsEditingReference(false);
    setSegments(task.segments);
    setDurationMs(task.durationMs);
    setCurrentTimeMs(0);
    setSetupTaskId(task.id);
    setSetupText(task.referenceText);
    setActiveRegionId(null);
    setSelectedText(null);
  };

  const switchTask = (
    targetIndex: number,
    completeCurrent = false,
  ) => {
    if (
      targetIndex < 0 ||
      targetIndex >= tasks.length ||
      targetIndex === currentTaskIndex
    ) {
      return;
    }

    const nextTasks = mergedTasks(
      completeCurrent
        ? "completed"
        : tasks[currentTaskIndex]?.status ?? "in_progress",
    ).map((task, index) =>
      index === targetIndex && task.status === "pending"
        ? { ...task, status: "in_progress" as const }
        : task,
    );

    setTasks(nextTasks);
    loadTask(nextTasks[targetIndex], targetIndex);
    setNotice(
      completeCurrent
        ? localized(
            locale,
            "当前任务已标记完成，已进入下一条。",
            "現在のタスクを完了にし、次のタスクへ移動しました。",
          )
        : localized(
            locale,
            `已切换到任务 ${nextTasks[targetIndex].id}。`,
            `タスク ${nextTasks[targetIndex].id} に切り替えました。`,
          ),
    );
  };

  const revokeImportedAudioUrls = () => {
    for (const url of objectUrlsRef.current) URL.revokeObjectURL(url);
    objectUrlsRef.current.clear();
  };

  const savedDraftForTask = (
    id: string,
    fallbackText: string,
  ): Pick<AnnotationTask, "referenceText" | "segments"> => {
    try {
      const stored = window.localStorage.getItem(`kotoba-align:${id}`);
      if (!stored) return { referenceText: fallbackText, segments: [] };
      const parsed = JSON.parse(stored) as {
        referenceText?: string;
        segments?: Segment[];
      };
      return {
        referenceText: parsed.referenceText?.trim() || fallbackText,
        segments: validSegments(parsed.segments),
      };
    } catch {
      window.localStorage.removeItem(`kotoba-align:${id}`);
      return { referenceText: fallbackText, segments: [] };
    }
  };

  const addImportedEntityOptions = (tasks: ReviewedImportTask[]) => {
    const knownTypes = new Set(entityOptionsRef.current.map((option) => option.value));
    const additions: EntityOption[] = [];

    for (const task of tasks) {
      for (const segment of task.segments) {
        const type = segment.entityType;
        if (
          BUILT_IN_ENTITY_TYPE_SET.has(type as BuiltInEntityType) ||
          knownTypes.has(type)
        ) {
          continue;
        }

        const label = segment.entityLabel ?? type;
        const short = Array.from(label)[0] ?? type.slice(0, 1);
        const nextStyle = CUSTOM_ENTITY_STYLES[additions.length % CUSTOM_ENTITY_STYLES.length];
        additions.push({
          value: type,
          label,
          labelJa: label,
          short,
          shortJa: short,
          ...nextStyle,
          isCustom: true,
        });
        knownTypes.add(type);
      }
    }

    if (additions.length === 0) return;

    setCustomEntityOptions((current) => {
      const used = new Set(current.map((option) => option.value));
      const next = [...current];
      for (const addition of additions) {
        if (!used.has(addition.value)) {
          next.push(addition);
          used.add(addition.value);
        }
      }
      return next;
    });
  };

  const findReviewAudioFile = (
    taskId: string,
    audioName: string,
    byFileName: Map<string, File>,
    byStem: Map<string, File>,
  ): File | undefined => {
    const candidates = new Set<string>();
    candidates.add(baseName(audioName).toLowerCase());
    candidates.add(taskId.toLowerCase());

    for (const candidate of candidates) {
      const byExact = byFileName.get(candidate);
      if (byExact) return byExact;
      const byStemMatch = byStem.get(candidate);
      if (byStemMatch) return byStemMatch;
    }
    return undefined;
  };

  const importReviewedAnnotations = async () => {
    if (!pendingReviewedJson || pendingReviewAudio.length === 0) {
      setNotice(
        localized(
          locale,
          "请先选择标注结果 JSON 和对应音频文件。",
          "先にアノテーション結果JSONと対応する音声ファイルを選択してください。",
        ),
      );
      return;
    }

    if (
      (segments.length > 0 || tasks.some((task) => task.segments.length > 0)) &&
      !window.confirm(
        localized(
          locale,
          "导入标注结果会替换当前任务列表，是否继续？",
          "アノテーション結果を読み込むと現在のタスクリストが置き換えられます。続行しますか？",
        ),
      )
    ) {
      return;
    }

    setIsImporting(true);
    const createdUrls: string[] = [];
    try {
      revokeImportedAudioUrls();
      const parsed = parseReviewedAnnotationPayload(
        await pendingReviewedJson.text(),
        locale,
      );

      const byFileName = new Map<string, File>();
      const byStem = new Map<string, File>();
      for (const file of pendingReviewAudio) {
        const fileName = file.name.toLowerCase();
        const stem = baseName(fileName);
        byFileName.set(fileName, file);
        byStem.set(stem, file);
      }

      const unmatched: string[] = [];
      const nextTasks: AnnotationTask[] = [];
      for (const item of parsed) {
        const matchedAudio = findReviewAudioFile(
          item.id,
          item.audioName,
          byFileName,
          byStem,
        );
        if (!matchedAudio) {
          unmatched.push(item.id);
          continue;
        }

        const audioUrl = URL.createObjectURL(matchedAudio);
        createdUrls.push(audioUrl);
        nextTasks.push({
          id: item.id,
          audioName: matchedAudio.name,
          audioUrl,
          referenceText: item.referenceText,
          segments: item.segments,
          durationMs: item.durationMs,
          status:
            item.status === "completed" && nextTasks.length > 0
              ? "completed"
              : "in_progress",
        });
      }

      if (unmatched.length > 0) {
        throw new Error(
          localized(
            locale,
            `有 ${unmatched.length} 条任务未匹配到音频：${unmatched.join("、")}`,
            `音声を照合できなかったタスクが${unmatched.length}件あります：${unmatched.join("、")}`,
          ),
        );
      }

      for (const createdUrl of createdUrls) {
        objectUrlsRef.current.add(createdUrl);
      }
      addImportedEntityOptions(parsed);
      setTasks(nextTasks);
      loadTask(nextTasks[0], 0);
      setPendingReviewedJson(null);
      setPendingReviewAudio([]);
      setNotice(
        localized(
          locale,
          `已读取 ${nextTasks.length} 条标注结果并进入审核。`,
          `アノテーション結果を ${nextTasks.length} 件読み込み、レビュー状態で表示します。`,
        ),
      );
    } catch (error) {
      for (const createdUrl of objectUrlsRef.current) {
        URL.revokeObjectURL(createdUrl);
      }
      for (const createdUrl of createdUrls) {
        URL.revokeObjectURL(createdUrl);
      }
      objectUrlsRef.current.clear();
      setNotice(
        error instanceof Error
          ? localized(
              locale,
              `读取标注结果失败：${error.message}`,
              `アノテーション結果の読み込みに失敗しました：${error.message}`,
            )
          : localized(locale, "读取标注结果失败。", "アノテーション結果の読み込みに失敗しました。"),
      );
    } finally {
      setIsImporting(false);
    }
  };

  const applyTaskSetup = () => {
    if (!setupTaskId.trim() || !setupText.trim() || !pendingAudio) {
      setNotice(
        localized(
          locale,
          "任务编号、音频文件和参考文本不能为空。",
          "タスクID、音声ファイル、参照テキストはすべて必須です。",
        ),
      );
      return;
    }

    if (
      (segments.length > 0 || tasks.some((task) => task.segments.length > 0)) &&
      !window.confirm(
        localized(
          locale,
          "载入单条任务会替换当前任务列表，是否继续？",
          "1件のタスクを読み込むと現在のタスクリストが置き換えられます。続行しますか？",
        ),
      )
    ) {
      return;
    }

    revokeImportedAudioUrls();
    const nextUrl = URL.createObjectURL(pendingAudio);
    objectUrlsRef.current.add(nextUrl);
    const draft = savedDraftForTask(setupTaskId.trim(), setupText.trim());
    const nextTask: AnnotationTask = {
      id: setupTaskId.trim(),
      audioName: pendingAudio.name,
      audioUrl: nextUrl,
      referenceText: draft.referenceText,
      segments: draft.segments,
      durationMs: 0,
      status: "in_progress",
    };
    setTasks([nextTask]);
    loadTask(nextTask, 0);
    setPendingAudio(null);
    setNotice(
      localized(
        locale,
        "任务已载入。拖选音频区间开始标注。",
        "タスクを読み込みました。音声区間をドラッグしてアノテーションを開始してください。",
      ),
    );
  };

  const importBatch = async () => {
    if (!pendingManifest || pendingBatchAudio.length === 0) {
      setNotice(
        localized(
          locale,
          "请先选择一份任务清单和对应的全部音频文件。",
          "タスクリストと対応するすべての音声ファイルを選択してください。",
        ),
      );
      return;
    }

    if (
      (segments.length > 0 || tasks.some((task) => task.segments.length > 0)) &&
      !window.confirm(
        localized(
          locale,
          "批量载入会替换当前任务列表，是否继续？",
          "一括読み込みを行うと現在のタスクリストが置き換えられます。続行しますか？",
        ),
      )
    ) {
      return;
    }

    setIsImporting(true);
    try {
      const rows = parseManifest(
        pendingManifest.name,
        await pendingManifest.text(),
        locale,
      );
      const duplicateIds = rows
        .map((row) => row.audioId)
        .filter((id, index, all) => all.indexOf(id) !== index);
      if (duplicateIds.length > 0) {
        throw new Error(
          localized(
            locale,
            `任务编号重复：${[...new Set(duplicateIds)].join("、")}`,
            `タスクIDが重複しています：${[...new Set(duplicateIds)].join("、")}`,
          ),
        );
      }

      const audioByName = new Map<string, File>();
      for (const file of pendingBatchAudio) {
        if (audioByName.has(file.name)) {
          throw new Error(
            localized(
              locale,
              `存在同名音频文件：${file.name}`,
              `同名の音声ファイルがあります：${file.name}`,
            ),
          );
        }
        audioByName.set(file.name, file);
      }

      const missing = rows.filter(
        (row) => !audioByName.has(baseName(row.audioFile)),
      );
      if (missing.length > 0) {
        const examples = missing
          .slice(0, 4)
          .map((row) => baseName(row.audioFile))
          .join("、");
        throw new Error(
          localized(
            locale,
            `有 ${missing.length} 个音频未匹配：${examples}${missing.length > 4 ? "…" : ""}`,
            `${missing.length}件の音声を照合できませんでした：${examples}${missing.length > 4 ? "…" : ""}`,
          ),
        );
      }

      revokeImportedAudioUrls();
      const nextTasks = rows.map((row, index): AnnotationTask => {
        const file = audioByName.get(baseName(row.audioFile));
        if (!file) {
          throw new Error(
            localized(
              locale,
              `无法读取音频：${row.audioFile}`,
              `音声を読み込めません：${row.audioFile}`,
            ),
          );
        }
        const url = URL.createObjectURL(file);
        objectUrlsRef.current.add(url);
        const draft = savedDraftForTask(row.audioId, row.referenceText);
        return {
          id: row.audioId,
          audioName: file.name,
          audioUrl: url,
          referenceText: draft.referenceText,
          segments: draft.segments,
          durationMs: 0,
          status: index === 0 ? "in_progress" : "pending",
        };
      });

      setTasks(nextTasks);
      loadTask(nextTasks[0], 0);
      setPendingManifest(null);
      setPendingBatchAudio([]);
      const restoredCount = nextTasks.filter(
        (task) => task.segments.length > 0,
      ).length;
      setNotice(
        localized(
          locale,
          `已批量载入 ${nextTasks.length} 条任务，音频均已匹配${
            restoredCount > 0 ? `，并恢复 ${restoredCount} 条本机草稿` : ""
          }。`,
          `${nextTasks.length}件のタスクを一括読み込みし、音声を照合しました${
            restoredCount > 0
              ? `。ローカル下書き${restoredCount}件も復元しました`
              : ""
          }。`,
        ),
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? localized(
              locale,
              `批量载入失败：${error.message}`,
              `一括読み込みに失敗しました：${error.message}`,
            )
          : localized(
              locale,
              "批量载入失败。",
              "一括読み込みに失敗しました。",
            ),
      );
    } finally {
      setIsImporting(false);
    }
  };

  const annotationPayload = (task: AnnotationTask) => ({
    schema_version: "1.0",
    audio_id: task.id,
    audio_file: task.audioName,
    duration_ms: task.durationMs,
    reference_text: task.referenceText,
    status: task.status,
    segments: [...task.segments]
      .sort((a, b) => a.startMs - b.startMs)
      .map((segment, index) => ({
        id: `${task.id}_${String(index + 1).padStart(3, "0")}`,
        start_ms: segment.startMs,
        end_ms: segment.endMs,
        text_start: segment.start,
        text_end: segment.end,
        text: segment.text,
        entity_type: segment.entityType,
        entity_label:
          segment.entityLabel ?? entityOptionFor(segment.entityType).label,
      })),
  });

  const downloadJson = (payload: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    const current = snapshotCurrentTask();
    downloadJson(annotationPayload(current), `${taskId}.annotation.json`);
    setTasks(mergedTasks());
    setNotice(
      localized(
        locale,
        "当前任务 JSON 已生成。原始音频没有被修改。",
        "現在のタスクのJSONを生成しました。元の音声は変更されていません。",
      ),
    );
  };

  const exportAllJson = () => {
    const currentTasks = mergedTasks();
    setTasks(currentTasks);
    downloadJson(
      {
        schema_version: "1.0",
        exported_at: new Date().toISOString(),
        task_count: currentTasks.length,
        tasks: currentTasks.map(annotationPayload),
      },
      "kotoba-align.annotations.json",
    );
    setNotice(
      localized(
        locale,
        `已导出 ${currentTasks.length} 条任务的整批 JSON。`,
        `${currentTasks.length}件のタスクを一括JSONとして出力しました。`,
      ),
    );
  };

  const downloadManifestTemplate = () => {
    const content =
      "audio_id,audio_file,reference_text\nJP_0001,JP_0001.wav,\"お客様の田中太郎様、ご登録住所は東京都新宿区です。\"\n";
    const blob = new Blob(["\uFEFF", content], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "kotoba-align-manifest.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const completeAndNext = () => {
    if (segments.length === 0) {
      setNotice(
        localized(
          locale,
          "当前任务还没有标注，完成前请至少绑定一个区间。",
          "現在のタスクにはアノテーションがありません。完了前に1区間以上登録してください。",
        ),
      );
      return;
    }
    if (
      (conflicts.timeOverlap || conflicts.textOverlap) &&
      !window.confirm(
        localized(
          locale,
          "当前任务存在重叠标注，仍要标记完成吗？",
          "現在のタスクに重複するアノテーションがあります。それでも完了にしますか？",
        ),
      )
    ) {
      return;
    }

    if (currentTaskIndex < tasks.length - 1) {
      switchTask(currentTaskIndex + 1, true);
      return;
    }

    const nextTasks = mergedTasks("completed");
    setTasks(nextTasks);
    setNotice(
      localized(
        locale,
        "最后一条任务已标记完成，可以整批导出 JSON。",
        "最後のタスクを完了にしました。一括JSONを出力できます。",
      ),
    );
  };

  const clearSegments = () => {
    if (
      segments.length > 0 &&
      !window.confirm(
        localized(
          locale,
          "确定清空当前任务的全部标注吗？",
          "現在のタスクのアノテーションをすべて削除しますか？",
        ),
      )
    ) {
      return;
    }
    regionsRef.current?.clearRegions();
    setSegments([]);
    setActiveRegionId(null);
    setSelectedText(null);
    setNotice(
      localized(
        locale,
        "当前任务的标注已清空。",
        "現在のタスクのアノテーションをすべて削除しました。",
      ),
    );
  };

  const startReferenceEditing = () => {
    setReferenceDraft(referenceText);
    setIsEditingReference(true);
    setSelectedText(null);
    window.getSelection()?.removeAllRanges();
    setNotice(
      localized(
        locale,
        "可以直接修正整段参考文本；保存后会同步到本机草稿和导出数据。",
        "参照テキストを直接修正できます。保存内容はローカル下書きと出力データに反映されます。",
      ),
    );
  };

  const cancelReferenceEditing = () => {
    setReferenceDraft(referenceText);
    setIsEditingReference(false);
    setNotice(
      localized(
        locale,
        "已取消文本编辑，原内容保持不变。",
        "テキスト編集をキャンセルしました。元の内容は変更されていません。",
      ),
    );
  };

  const saveReferenceEditing = () => {
    if (!referenceDraft.trim()) {
      setNotice(
        localized(
          locale,
          "参考文本不能为空，请补充内容后再保存。",
          "参照テキストは空にできません。内容を入力してから保存してください。",
        ),
      );
      return;
    }

    if (referenceDraft === referenceText) {
      setIsEditingReference(false);
      setNotice(
        localized(
          locale,
          "文本没有变化，无需保存。",
          "テキストに変更はありません。",
        ),
      );
      return;
    }

    const shouldClearAnnotations = segments.length > 0;
    if (
      shouldClearAnnotations &&
      !window.confirm(
        localized(
          locale,
          `修改参考文本会使文字位置发生变化，并清空当前任务已有的 ${segments.length} 条标注。是否继续保存？`,
          `参照テキストを変更すると文字位置が変わるため、現在の${segments.length}件のアノテーションが削除されます。保存を続けますか？`,
        ),
      )
    ) {
      return;
    }

    if (shouldClearAnnotations) {
      segmentsRef.current = [];
      regionsRef.current?.clearRegions();
      setSegments([]);
      setActiveRegionId(null);
      previousDraftRegionRef.current = null;
    }

    setReferenceText(referenceDraft);
    setSetupText(referenceDraft);
    setTasks((current) =>
      current.map((task, index) =>
        index === currentTaskIndex
          ? {
              ...task,
              referenceText: referenceDraft,
              segments: shouldClearAnnotations ? [] : segments,
              status: "in_progress",
            }
          : task,
      ),
    );
    setSelectedText(null);
    setIsEditingReference(false);
    window.getSelection()?.removeAllRanges();
    setNotice(
      shouldClearAnnotations
        ? localized(
            locale,
            "文本已更新；因文字位置变化，当前任务的旧标注已清空。",
            "テキストを更新しました。文字位置が変わったため、現在のアノテーションは削除されました。",
          )
        : localized(
            locale,
            "文本已更新并保存到本机草稿。",
            "テキストを更新し、ローカル下書きに保存しました。",
          ),
    );
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT"
      ) {
        return;
      }

      if (event.code === "Space") {
        event.preventDefault();
        waveRef.current?.playPause();
      }
      if (event.code === "Enter" && activeRegionId && selectedText) {
        event.preventDefault();
        bindSelection();
      }
      if (event.code === "Backspace" && activeSegment) {
        event.preventDefault();
        deleteSegment(activeSegment.id);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeRegionId,
    activeSegment,
    bindSelection,
    deleteSegment,
    selectedText,
  ]);

  const renderedText = Array.from(referenceText).map((character, index) => {
    const segment = segments.find(
      (candidate) => index >= candidate.start && index < candidate.end,
    );
    const isDraft =
      selectedText &&
      index >= selectedText.start &&
      index < selectedText.end;
    const option = segment
      ? entityMap[segment.entityType] ?? FALLBACK_ENTITY_OPTION
      : null;

    return (
      <span
        className={[
          "reference-character",
          segment ? "is-annotated" : "",
          segment?.id === activeRegionId ? "is-active" : "",
          isDraft ? "is-draft" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-segment-id={segment?.id}
        key={`${index}-${character}`}
        onClick={() => segment && selectSegment(segment)}
        style={
          option
            ? ({
                "--mark-color": option.tint,
                "--mark-edge": option.color,
              } as React.CSSProperties)
            : undefined
        }
      >
        {character}
      </span>
    );
  });

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            言
          </div>
          <div>
            <strong>Kotoba Align</strong>
            <span>{copy.appSubtitle}</span>
          </div>
        </div>

        <div className="task-progress" aria-label={copy.taskProgressLabel}>
          <span>
            {completedTaskCount} {copy.tasksCompletedSuffix}
          </span>
          <strong>{currentTaskIndex + 1}</strong>
          <span>/ {tasks.length}</span>
        </div>

        <div className="topbar-actions">
          <div
            aria-label={copy.languageLabel}
            className="language-switch"
            role="group"
          >
            <button
              aria-pressed={locale === "zh"}
              className={locale === "zh" ? "is-active" : ""}
              onClick={() => changeLocale("zh")}
              type="button"
            >
              中文
            </button>
            <button
              aria-pressed={locale === "ja"}
              className={locale === "ja" ? "is-active" : ""}
              onClick={() => changeLocale("ja")}
              type="button"
            >
              日本語
            </button>
          </div>
          <span className="save-state">
            <i aria-hidden="true" />
            {savedAt ? `${savedAt} ${copy.savedSuffix}` : copy.localDraft}
          </span>
          <button className="button button-ghost" onClick={exportAllJson}>
            {copy.exportAll}
          </button>
        </div>
      </header>

      <section className="workspace">
        <div className="workspace-main">
          <details className="task-setup">
            <summary>
              <span>{copy.importTasks}</span>
              <small>{copy.importSummary}</small>
            </summary>
            <div className="import-panels">
              <section className="batch-import-panel">
                <div className="import-panel-heading">
                  <div>
                    <strong>{copy.batchImport}</strong>
                    <span>{copy.batchImportDescription}</span>
                  </div>
                  <button
                    className="text-button"
                    onClick={downloadManifestTemplate}
                    type="button"
                  >
                    {copy.downloadCsvTemplate}
                  </button>
                </div>
                <div className="batch-import-grid">
                  <label>
                    <span>{copy.manifestLabel}</span>
                    <input
                      accept=".csv,.json,.jsonl"
                      onChange={(event) =>
                        setPendingManifest(event.target.files?.[0] ?? null)
                      }
                      type="file"
                    />
                  </label>
                  <label>
                    <span>{copy.batchAudioLabel}</span>
                    <input
                      accept="audio/*"
                      multiple
                      onChange={(event) =>
                        setPendingBatchAudio(
                          Array.from(event.target.files ?? []),
                        )
                      }
                      type="file"
                    />
                  </label>
                  <button
                    className="button button-primary"
                    disabled={isImporting}
                    onClick={importBatch}
                  >
                    {isImporting ? copy.importing : copy.loadBatch}
                  </button>
                </div>
                <p className="manifest-hint">
                  {copy.manifestRequired} {copy.selectedAudioPrefix}{" "}
                  {pendingBatchAudio.length} {copy.selectedAudioSuffix}
                </p>
              </section>

              <section className="batch-import-panel">
                <div className="import-panel-heading">
                  <div>
                    <strong>{copy.reviewImport}</strong>
                    <span>{copy.reviewImportDescription}</span>
                  </div>
                </div>
                <div className="batch-import-grid">
                  <label>
                    <span>{copy.reviewJsonLabel}</span>
                    <input
                      accept=".json"
                      onChange={(event) =>
                        setPendingReviewedJson(event.target.files?.[0] ?? null)
                      }
                      type="file"
                    />
                  </label>
                  <label>
                    <span>{copy.reviewAudioLabel}</span>
                    <input
                      accept="audio/*"
                      multiple
                      onChange={(event) =>
                        setPendingReviewAudio(Array.from(event.target.files ?? []))
                      }
                      type="file"
                    />
                  </label>
                  <button
                    className="button button-dark"
                    disabled={isImporting}
                    onClick={importReviewedAnnotations}
                  >
                    {isImporting ? copy.importing : copy.loadReviewed}
                  </button>
                </div>
                <p className="manifest-hint">
                  {copy.reviewHelpText} {copy.selectedAudioPrefix}{" "}
                  {pendingReviewAudio.length} {copy.selectedAudioSuffix}
                </p>
              </section>

              <section className="single-import-panel">
                <div className="import-panel-heading">
                  <div>
                    <strong>{copy.singleImport}</strong>
                    <span>{copy.singleImportDescription}</span>
                  </div>
                </div>
                <div className="task-setup-grid">
                  <label className="setup-id">
                    <span>{copy.taskId}</span>
                    <input
                      placeholder={copy.taskIdPlaceholder}
                      value={setupTaskId}
                      onChange={(event) => setSetupTaskId(event.target.value)}
                    />
                  </label>
                  <div className="setup-audio">
                    <span className="setup-field-label">{copy.audioFile}</span>
                    <label className="file-picker">
                      <input
                        accept="audio/*"
                        onChange={(event) =>
                          setPendingAudio(event.target.files?.[0] ?? null)
                        }
                        type="file"
                      />
                      <span className="file-picker-action">
                        {copy.chooseFile}
                      </span>
                      <span
                        className={[
                          "file-picker-name",
                          pendingAudio ? "has-file" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        title={pendingAudio?.name}
                      >
                        {pendingAudio?.name ?? copy.noAudioSelected}
                      </span>
                    </label>
                  </div>
                  <label className="setup-text">
                    <span>{copy.fullReferenceText}</span>
                    <textarea
                      placeholder={copy.referencePlaceholder}
                      rows={4}
                      value={setupText}
                      onChange={(event) => setSetupText(event.target.value)}
                    />
                  </label>
                  <div className="single-import-footer">
                    <span>{copy.audioLocalOnly}</span>
                    <button
                      className="button button-dark"
                      disabled={
                        !setupTaskId.trim() ||
                        !setupText.trim() ||
                        !pendingAudio
                      }
                      onClick={applyTaskSetup}
                    >
                      {copy.loadAndStart}
                    </button>
                  </div>
                </div>
              </section>
            </div>
          </details>

          <section
            className="task-navigator"
            aria-label={copy.taskNavigatorLabel}
          >
            <button
              className="icon-button"
              disabled={currentTaskIndex === 0}
              onClick={() => switchTask(currentTaskIndex - 1)}
            >
              {copy.previousTask}
            </button>
            <label>
              <span>{copy.currentTask}</span>
              <select
                onChange={(event) => switchTask(Number(event.target.value))}
                value={currentTaskIndex}
              >
                {tasks.map((task, index) => (
                  <option key={`${task.id}-${index}`} value={index}>
                    {index + 1}. {task.id} ·{" "}
                    {task.status === "completed"
                      ? copy.completed
                      : task.status === "in_progress"
                        ? copy.inProgress
                        : copy.pending}
                  </option>
                ))}
              </select>
            </label>
            <span
              className={`task-status status-${
                tasks[currentTaskIndex]?.status ?? "pending"
              }`}
            >
              {tasks[currentTaskIndex]?.status === "completed"
                ? copy.completed
                : tasks[currentTaskIndex]?.status === "in_progress"
                  ? copy.inProgress
                  : copy.pending}
            </span>
            <button
              className="icon-button"
              disabled={currentTaskIndex >= tasks.length - 1}
              onClick={() => switchTask(currentTaskIndex + 1)}
            >
              {copy.nextTask}
            </button>
          </section>

          <section className="reference-card">
            <div className="section-heading">
              <div>
                <span className="eyebrow">REFERENCE TEXT</span>
                <h1>{copy.referenceHeading}</h1>
              </div>
              <div className="reference-heading-actions">
                {!isEditingReference && (
                  <button
                    className="reference-edit-button"
                    onClick={startReferenceEditing}
                    type="button"
                  >
                    {copy.editReferenceText}
                  </button>
                )}
                <div className="coverage">
                  <span>{copy.linkedCharacters}</span>
                  <strong>
                    {annotatedCharacters}
                    <small> / {referenceText.length}</small>
                  </strong>
                </div>
              </div>
            </div>

            {isEditingReference ? (
              <div className="reference-editor">
                <textarea
                  aria-label={copy.referenceEditorAria}
                  autoFocus
                  onChange={(event) => setReferenceDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      cancelReferenceEditing();
                    }
                    if (
                      event.key === "Enter" &&
                      (event.ctrlKey || event.metaKey)
                    ) {
                      event.preventDefault();
                      saveReferenceEditing();
                    }
                  }}
                  rows={6}
                  value={referenceDraft}
                />
                <div className="reference-editor-footer">
                  <span>{copy.referenceEditorHint}</span>
                  <div className="reference-editor-actions">
                    <button
                      className="button button-ghost-light"
                      onClick={cancelReferenceEditing}
                      type="button"
                    >
                      {copy.cancel}
                    </button>
                    <button
                      className="button button-primary"
                      disabled={!referenceDraft.trim()}
                      onClick={saveReferenceEditing}
                      type="button"
                    >
                      {copy.saveReferenceText}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div
                  aria-label={copy.referenceAria}
                  className="reference-text"
                  onMouseUp={selectReferenceText}
                  ref={referenceRef}
                >
                  {renderedText}
                </div>

                <div className="selection-strip">
                  <span className="selection-label">{copy.currentText}</span>
                  <strong>
                    {selectedText?.text ??
                      (activeSegment?.text || copy.selectReferenceText)}
                  </strong>
                  {selectedText && (
                    <span className="selection-offset">
                      {copy.characterPrefix} {selectedText.start}–
                      {selectedText.end}
                    </span>
                  )}
                </div>
              </>
            )}
          </section>

          <section className="waveform-card">
            <div className="section-heading compact">
              <div>
                <span className="eyebrow">AUDIO TIMELINE</span>
                <h2>{audioName}</h2>
              </div>
              <div className="audio-clock">
                <strong>{formatTime(currentTimeMs)}</strong>
                <span>/ {formatTime(durationMs)}</span>
              </div>
            </div>

            <div className="waveform-frame">
              <div className="waveform" ref={waveformContainerRef} />
              <div className="waveform-hint">
                {copy.waveformHint}
              </div>
            </div>

            <div className="transport">
              <div className="transport-buttons">
                <button
                  aria-label={copy.backHalfSecond}
                  className="icon-button"
                  onClick={() =>
                    waveRef.current?.setTime(
                      Math.max(0, currentTimeMs / 1000 - 0.5),
                    )
                  }
                >
                  −0.5
                </button>
                <button
                  className="play-button"
                  onClick={() => waveRef.current?.playPause()}
                >
                  <span aria-hidden="true">{isPlaying ? "Ⅱ" : "▶"}</span>
                  {isPlaying ? copy.pause : copy.play}
                </button>
                <button
                  aria-label={copy.forwardHalfSecond}
                  className="icon-button"
                  onClick={() =>
                    waveRef.current?.setTime(
                      Math.min(durationMs / 1000, currentTimeMs / 1000 + 0.5),
                    )
                  }
                >
                  +0.5
                </button>
                <button
                  className="loop-button"
                  disabled={!activeRegionId}
                  onClick={() => activeRegion()?.play()}
                >
                  {copy.playRegion}
                </button>
              </div>

              <label className="zoom-control">
                <span>{copy.zoom}</span>
                <input
                  aria-label={copy.zoomAria}
                  max="320"
                  min="24"
                  onChange={(event) => {
                    const nextZoom = Number(event.target.value);
                    zoomRef.current = nextZoom;
                    setZoom(nextZoom);
                  }}
                  type="range"
                  value={zoom}
                />
              </label>
            </div>
          </section>

          <section className="binding-panel">
            <div>
              <span className="eyebrow">BIND SELECTION</span>
              <h2>{copy.bindHeading}</h2>
              <p>{notice}</p>
            </div>

            <div className="binding-controls">
              <div className="binding-actions">
                <div className="entity-control">
                  <div className="entity-label-row">
                    <label htmlFor="entity-type-select">{copy.entityType}</label>
                    <button
                      aria-expanded={isCustomEntityEditorOpen}
                      className="entity-add-button"
                      onClick={() =>
                        setIsCustomEntityEditorOpen((current) => !current)
                      }
                      type="button"
                    >
                      {isCustomEntityEditorOpen
                        ? copy.collapse
                        : copy.addCustom}
                    </button>
                  </div>
                  <select
                    id="entity-type-select"
                    value={entityType}
                    onChange={(event) => setEntityType(event.target.value)}
                  >
                    <optgroup label={copy.commonTypes}>
                      {BUILT_IN_ENTITY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {entityDisplayLabel(option, locale)}
                        </option>
                      ))}
                    </optgroup>
                    {customEntityOptions.length > 0 && (
                      <optgroup label={copy.customTypes}>
                        {customEntityOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {entityDisplayLabel(option, locale)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
                <button
                  className="button button-primary"
                  disabled={!activeRegionId || !selectedText}
                  onClick={bindSelection}
                >
                  {activeSegment
                    ? copy.updateAnnotation
                    : copy.bindAnnotation}
                  <kbd>Enter</kbd>
                </button>
              </div>
              {isCustomEntityEditorOpen && (
                <div className="custom-entity-editor">
                  <input
                    aria-label={copy.customEntityName}
                    autoFocus
                    maxLength={24}
                    onChange={(event) => setCustomEntityName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addCustomEntityType();
                      }
                    }}
                    placeholder={copy.customEntityPlaceholder}
                    value={customEntityName}
                  />
                  <button
                    className="button button-dark"
                    onClick={addCustomEntityType}
                    type="button"
                  >
                    {copy.addAndSelect}
                  </button>
                  <small>{copy.customSavedHint}</small>
                </div>
              )}
            </div>
          </section>
        </div>

        <aside className="annotation-rail">
          <div className="rail-heading">
            <div>
              <span className="eyebrow">ANNOTATIONS</span>
              <h2>{copy.annotationsHeading}</h2>
            </div>
            <span className="count-badge">{segments.length}</span>
          </div>

          <div className="summary-grid">
            <div>
              <span>{copy.annotatedDuration}</span>
              <strong>{(annotatedDuration / 1000).toFixed(1)}s</strong>
            </div>
            <div>
              <span>{copy.dataStatus}</span>
              <strong
                className={
                  conflicts.timeOverlap || conflicts.textOverlap
                    ? "status-warning"
                    : "status-good"
                }
              >
                {conflicts.timeOverlap || conflicts.textOverlap
                  ? copy.needsReview
                  : copy.normal}
              </strong>
            </div>
          </div>

          <div className="annotation-list">
            {sortedSegments.length === 0 ? (
              <div className="empty-state">
                <div aria-hidden="true">01</div>
                <h3>{copy.noAnnotations}</h3>
                <p>{copy.noAnnotationsDescription}</p>
              </div>
            ) : (
              sortedSegments.map((segment, index) => {
                const option =
                  entityMap[segment.entityType] ?? FALLBACK_ENTITY_OPTION;
                return (
                  <article
                    className={[
                      "annotation-card",
                      segment.id === activeRegionId ? "is-active" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    key={segment.id}
                    onClick={() => selectSegment(segment)}
                    style={
                      {
                        "--entity-color": option.color,
                        "--entity-tint": option.tint,
                      } as React.CSSProperties
                    }
                  >
                    <div className="annotation-index">
                      {String(index + 1).padStart(2, "0")}
                    </div>
                    <div className="annotation-body">
                      <div className="annotation-meta">
                        <span>
                          {formatTime(segment.startMs)} —{" "}
                          {formatTime(segment.endMs)}
                        </span>
                        <select
                          aria-label={localized(
                            locale,
                            `第 ${index + 1} 条实体类型`,
                            `${index + 1}件目のエンティティ種別`,
                          )}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) =>
                            changeEntityType(
                              segment.id,
                              event.target.value as EntityType,
                            )
                          }
                          value={segment.entityType}
                        >
                          {entityOptions.map((entity) => (
                            <option key={entity.value} value={entity.value}>
                              {entityDisplayLabel(entity, locale)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <p lang="ja">{segment.text}</p>
                      <div className="annotation-footer">
                        <span>{segment.endMs - segment.startMs} ms</span>
                        <button
                          onClick={(event) => {
                            event.stopPropagation();
                            deleteSegment(segment.id);
                          }}
                        >
                          {copy.delete}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>

          <div className="rail-footer">
            <button className="text-button danger" onClick={clearSegments}>
              {copy.clearAnnotations}
            </button>
            <div className="rail-footer-actions">
              <button className="button button-ghost-light" onClick={exportJson}>
                {copy.exportCurrent}
              </button>
              <button className="button button-dark" onClick={completeAndNext}>
                {currentTaskIndex < tasks.length - 1
                  ? copy.completeAndNext
                  : copy.markComplete}
              </button>
            </div>
          </div>
        </aside>
      </section>
    </main>
  );
}
