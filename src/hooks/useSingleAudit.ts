// Dosya Yolu: src/hooks/useSingleAudit.ts
'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/src/utils/supabase/client';

import type { Audit } from './useAuditHistory';
import { readAuditReport, type AuditReportData } from '@/src/types/audit';

export function useSingleAudit(id: string | undefined) {
  const [audit, setAudit] = useState<Audit | null>(null);
  const [parsedData, setParsedData] = useState<AuditReportData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  
  const supabase = createClient();

  useEffect(() => {
    if (!id) return;

    const fetchAudit = async () => {
      setIsLoading(true);
      const { data, error } = await supabase
        .from('audits')
        .select('*')
        .eq('id', id)
        .single();

      if (data && !error) {
        const parsed = readAuditReport(data.raw_data);
        setAudit({ ...data, raw_data: parsed });
        setParsedData(parsed);
      }
      setIsLoading(false);
    };

    fetchAudit();
  }, [id, supabase]);

  return { audit, parsedData, isLoading };
}