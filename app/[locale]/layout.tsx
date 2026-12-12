import { publicDemo } from '@/lib/publicDemo/client';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Dela_Gothic_One, JetBrains_Mono, Zen_Kaku_Gothic_New } from 'next/font/google';
import { routing } from '@/i18n/routing';
import '../globals.css';

const display = Dela_Gothic_One({ weight: '400', subsets: ['latin'], variable: '--font-display', preload: false });
const body = Zen_Kaku_Gothic_New({ weight: ['400', '500', '700', '900'], subsets: ['latin'], variable: '--font-body', preload: false });
const mono = JetBrains_Mono({ weight: ['400', '600', '700'], subsets: ['latin'], variable: '--font-mono' });

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'app' });
  return { title: `${t('name')} · ${t('tagline')}`, description: publicDemo ? t('demoDescription') : t('description') };
}

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return (
    <html lang={locale} className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
