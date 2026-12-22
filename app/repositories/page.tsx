'use client';

import React, { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

function RepositoriesRedirectInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const url = searchParams.get('url') || '';

  useEffect(() => {
    const dest = url ? `/?url=${encodeURIComponent(url)}` : '/';
    router.replace(dest);
  }, [router, url]);

  return (
    <div className="min-h-screen bg-[#eef0ff] p-8 text-[14px] text-[#5e6082]">
      Opening Scan &amp; Fix workspace...
    </div>
  );
}

export default function RepositoriesPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#eef0ff] p-8 text-[14px] text-[#5e6082]">Loading...</div>}>
      <RepositoriesRedirectInner />
    </Suspense>
  );
}
