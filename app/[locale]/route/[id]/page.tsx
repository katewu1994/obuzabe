import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { RouteReader } from '@/components/reader/RouteReader';
import { ROUTE_IDS, isRouteId } from '@/lib/wall';

export function generateStaticParams() {
  return ROUTE_IDS.map((id) => ({ id }));
}

export default async function RoutePage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!isRouteId(id)) notFound();
  return (
    <Suspense>
      <RouteReader key={id} routeId={id} />
    </Suspense>
  );
}
