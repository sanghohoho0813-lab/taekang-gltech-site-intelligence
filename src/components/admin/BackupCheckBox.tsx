"use client";

/** 받아 둔 백업 파일 확인 (D-123 · 대표 · 실제 운영) — 고른 파일을 이 기기 안에서만 열어 본다 */
import { useRef, useState } from "react";
import { FileSearch } from "lucide-react";
import { useMe } from "@/lib/data/hooks";
import { checkBackupFile } from "@/lib/browser/backupFiles";
import type { BackupCheck } from "@/lib/domain/backupCheck";
import { Button, Notice } from "@/components/ui/primitives";

export function BackupCheckBox() {
  const { db } = useMe();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<(BackupCheck & { name: string })[]>([]);
  if (!db) return null;
  const check = async (files: File[]) => {
    setBusy(true);
    setOut([]);
    try {
      for (const f of files) {
        const r = await checkBackupFile(f, db);
        setOut((x) => [...x, { ...r, name: f.name }]);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div id="backup-check" className="mx-5 mb-5 scroll-mt-24 space-y-3 rounded-xl border border-line bg-surface-2 p-4" data-testid="backup-check">
      <div>
        <p className="text-[0.92rem] font-bold">받아 둔 파일 확인</p>
        <p className="text-[0.8rem] text-ink-3">전체 자료 파일(.gz)과 사진 백업(.zip)이 정말 열리는지, 받은 뒤 무엇이 더 생겼는지 봅니다. 파일은 이 기기에서만 열고 어디로도 보내지 않습니다.</p>
      </div>
      <input
        ref={ref}
        type="file"
        multiple
        accept=".gz,.json,.zip,application/gzip,application/json,application/zip"
        className="sr-only"
        aria-label="확인할 백업 파일"
        tabIndex={-1}
        data-testid="backup-check-file"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void check(files);
        }}
      />
      <Button size="sm" icon={<FileSearch size={15} />} onClick={() => ref.current?.click()} disabled={busy} data-testid="backup-check-pick">
        {busy ? "여는 중…" : "파일 골라 확인하기"}
      </Button>
      <div className="space-y-2" role="status">
        {out.map((r, i) => (
          <div key={i} data-testid="backup-check-result" data-tone={r.tone}>
            <Notice tone={r.tone} title={r.title}>
              <p className="break-all text-[0.78rem] text-ink-3">{r.name}</p>
              {r.lines.map((l) => (
                <p key={l}>{l}</p>
              ))}
            </Notice>
          </div>
        ))}
      </div>
    </div>
  );
}
