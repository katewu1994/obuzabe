import { setRequestLocale } from 'next-intl/server';
import { DemoPanel } from '@/components/admin/DemoPanel';

export default async function DemoPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DemoPanel />;
}
