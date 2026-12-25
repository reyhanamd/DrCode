import { NextResponse } from 'next/server';
import { isNvidiaConfigured } from '@/lib/nvidia-ai';

export async function GET() {
  const configured = isNvidiaConfigured();
  return NextResponse.json({
    status: configured ? 'ready' : 'unavailable',
    confidenceTarget: 100,
  });
}
