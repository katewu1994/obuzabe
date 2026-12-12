import { setRequestLocale } from 'next-intl/server';
import { AnnotateTool } from '@/components/admin/AnnotateTool';

export default async function AnnotatePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AnnotateTool />;
}
