import { useRef } from 'react';
import { CircleX, CloudUpload, HardDrive, LoaderCircle, Trash2 } from 'lucide-react';
import { DEVICE_ACCEPT, addDeviceFiles, deleteDeviceDoc, useDeviceDocs } from '../../services/deviceDocs';
import { formatBytes } from '../../utils/format';

/**
 * Documents added on this device: read in the browser (works with no internet), searchable offline
 * and used by the local AI. Signed in, files are uploaded to the private library automatically when online.
 */
export function DeviceDocuments() {
  const docs = useDeviceDocs();
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <section className="mt-10" data-testid="device-docs" aria-label="Documents on this device">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-cyan">
            <HardDrive className="h-3.5 w-3.5" aria-hidden /> Add documents offline · read on this device
          </p>
          <p className="mt-1 text-[13px] text-ink-2">
            PDF, DOCX, TXT, HTML and photos are read right here with no internet (photos and scanned pages with OCR). They are
            searchable offline, used by the local AI, and, if you are signed in, uploaded to your private library when you are back online.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => input.current?.click()} data-testid="device-add">
          <CloudUpload className="h-3.5 w-3.5" aria-hidden /> Add files
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={DEVICE_ACCEPT}
          className="sr-only"
          data-testid="device-input"
          onChange={(e) => {
            if (e.target.files?.length) void addDeviceFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {docs && docs.length > 0 && (
        <ul className="divide-y divide-line/40 border-y border-line/40">
          {docs.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2.5" data-testid="device-doc">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] text-ink">{d.title}</p>
                <p className="truncate font-mono text-[10.5px] text-ink-3">
                  {d.fileType} · {formatBytes(d.size)} ·{' '}
                  {d.status === 'reading'
                    ? d.note ?? 'Reading…'
                    : d.status === 'uploading'
                      ? 'Uploading to your library…'
                      : d.status === 'failed'
                        ? d.note ?? 'Could not read this file'
                        : d.pending
                          ? `${d.text.length.toLocaleString()} characters · uploaded to the offline library · copied to the server when online`
                          : `${d.text.length.toLocaleString()} characters · on this device`}
                </p>
              </div>
              {(d.status === 'reading' || d.status === 'uploading') && <LoaderCircle className="h-4 w-4 animate-spin text-cyan" aria-hidden />}
              {d.status === 'failed' && <CircleX className="h-4 w-4 text-signal" aria-hidden />}
              <button
                type="button"
                onClick={() => window.confirm(`Remove “${d.title}” from this device?`) && void deleteDeviceDoc(d.id)}
                className="p-1.5 text-ink-3 hover:text-signal"
                aria-label={`Remove ${d.title}`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
