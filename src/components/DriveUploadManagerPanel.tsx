import { AnimatePresence, motion } from 'motion/react';
import { DriveUploadTask, DriveUploadTaskStatus } from '../types/music';
import {
  formatUploadEta,
  formatUploadSpeed,
  summarizeUploadQueue,
} from '../utils/driveUploadManager';
import { useMotionPreferences } from '../utils/useMotionPreferences';

export interface DriveUploadManagerPanelProps {
  tasks: DriveUploadTask[];
  onCancelUpload: (taskId: string) => void;
  onRetryUpload: (taskId: string) => void;
  onClearFinished: () => void;
  compact?: boolean;
}

function getTaskStatusStyle(status: DriveUploadTaskStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'uploading':
      return {
        label: 'Uploading',
        classes: 'bg-electric-orange-soft text-electric-orange border-electric-orange/40',
      };
    case 'queued':
      return {
        label: 'Queued',
        classes: 'bg-surface-secondary text-on-surface-muted border-outline-subtle/60',
      };
    case 'completed':
      return {
        label: 'Completed',
        classes: 'bg-success/15 text-success border-success/30',
      };
    case 'failed':
      return {
        label: 'Failed',
        classes: 'bg-error/15 text-error border-error/35',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        classes: 'bg-warning/15 text-warning border-warning/35',
      };
  }
}

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  const mb = bytes / (1024 * 1024);
  return mb < 0.1 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${mb.toFixed(2)} MB`;
}

export function DriveUploadManagerPanel({
  tasks,
  onCancelUpload,
  onRetryUpload,
  onClearFinished,
  compact = false,
}: DriveUploadManagerPanelProps) {
  const { prefersReducedMotion } = useMotionPreferences();
  if (tasks.length === 0) return null;

  const summary = summarizeUploadQueue(tasks);
  const hasFinished = summary.completed + summary.cancelled + summary.failed > 0;

  return (
    <section
      aria-label="Google Drive music upload manager"
      data-testid="drive-upload-manager"
      className={`rounded-xl bg-surface-elevated border border-outline-subtle/60 flex flex-col gap-3.5 ${
        compact ? 'p-4' : 'p-5'
      }`}
    >
      {/* Header + Live Queue Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-title text-title-md text-on-surface">
              Google Drive Upload Manager
            </h3>
            <span className="font-mono text-[11px] text-on-surface-muted">
              Music Only · Resumable Original Bytes
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 mt-1 font-mono text-mono-sm text-on-surface-muted tabular-nums">
            <span className={summary.uploading > 0 ? 'text-electric-orange' : ''}>
              Uploading: {summary.uploading}
            </span>
            <span>Queued: {summary.queued}</span>
            <span className={summary.completed > 0 ? 'text-success' : ''}>
              Completed: {summary.completed}
            </span>
            {summary.failed > 0 && (
              <span className="text-error">Failed: {summary.failed}</span>
            )}
            {summary.cancelled > 0 && (
              <span className="text-warning">Cancelled: {summary.cancelled}</span>
            )}
          </div>
        </div>

        {hasFinished && (
          <button
            type="button"
            onClick={onClearFinished}
            className="px-3 py-1.5 rounded-full bg-surface-secondary text-on-surface-muted hover:text-on-surface font-label text-label-sm transition-colors self-start sm:self-auto shrink-0"
          >
            Clear Finished
          </button>
        )}
      </div>

      {/* Active & Historical Upload Task Rows */}
      <ul className="flex flex-col gap-2.5">
        <AnimatePresence initial={false}>
          {tasks.map((task) => {
            const badge = getTaskStatusStyle(task.status);
            const isWorking = task.status === 'uploading' || task.status === 'queued';
            const canRetry = task.status === 'failed' || task.status === 'cancelled';

            return (
              <motion.li
                key={task.id}
                layout={!prefersReducedMotion}
                initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, height: 0 }}
                className="rounded-lg bg-surface-secondary/60 border border-outline-subtle/50 p-3.5 flex flex-col gap-2"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-title text-body-md text-on-surface truncate">
                        {task.trackTitle}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-mono text-[10px] border shrink-0 ${badge.classes}`}
                      >
                        {task.status === 'uploading'
                          ? `Uploading ${task.progressPercent}%`
                          : badge.label}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-on-surface-muted truncate mt-0.5 tabular-nums">
                      {task.fileName} · {formatBytesMb(task.fileSizeBytes)} · Folder:{' '}
                      {task.destinationFolderName}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isWorking && (
                      <button
                        type="button"
                        onClick={() => onCancelUpload(task.id)}
                        className="px-3 py-1 rounded-full bg-surface-elevated border border-outline-subtle text-on-surface-muted hover:text-error font-label text-label-sm transition-colors"
                      >
                        Cancel
                      </button>
                    )}
                    {canRetry && (
                      <button
                        type="button"
                        onClick={() => onRetryUpload(task.id)}
                        className="px-3 py-1 rounded-full bg-electric-orange text-on-electric-orange font-label text-label-sm hover:opacity-90 transition-opacity"
                      >
                        {task.resumableSessionUri ? 'Resume Upload' : 'Retry Upload'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar & Live Throughput */}
                {(task.status === 'uploading' ||
                  task.status === 'queued' ||
                  task.status === 'completed') && (
                  <div className="flex flex-col gap-1">
                    <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${
                          task.status === 'completed'
                            ? 'bg-success'
                            : 'bg-electric-orange'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, task.progressPercent))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono text-[11px] text-on-surface-muted tabular-nums">
                      <span>
                        {formatBytesMb(task.bytesUploaded)} / {formatBytesMb(task.fileSizeBytes)}
                      </span>
                      <span>
                        {task.status === 'uploading'
                          ? `${formatUploadSpeed(task.speedBytesPerSec)} · ${formatUploadEta(
                              task.etaSeconds
                            )}`
                          : task.status === 'completed'
                            ? task.driveFileId
                              ? `Verified Drive ID: ${task.driveFileId.slice(0, 12)}…`
                              : 'Saved to Google Drive'
                            : 'Waiting for open upload slot…'}
                      </span>
                    </div>
                  </div>
                )}

                {/* Honest Error Details */}
                {task.errorMessage && (
                  <div
                    role="alert"
                    className="rounded-md bg-error/10 border border-error/30 px-2.5 py-1.5 font-body text-body-sm text-error"
                  >
                    {task.errorMessage}
                  </div>
                )}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
    </section>
  );
}
