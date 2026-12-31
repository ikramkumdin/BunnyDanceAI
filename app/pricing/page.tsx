import type { Metadata } from 'next';
import Link from 'next/link';
import Footer from '@/components/Footer';
import PricingPlans, { PricingPlanCard, PricingPackCard } from '@/components/PricingPlans';

export const metadata: Metadata = {
  title: 'Pricing - WaifuDance AI',
  description:
    'Monthly and annual plans plus one-time credit packs for WaifuDance AI. Turn photos into dance videos for TikTok, Reels, and Shorts.',
  alternates: { canonical: '/pricing' },
  openGraph: {
    title: 'Pricing - WaifuDance AI',
    description:
      'Monthly and annual plans plus one-time credit packs for WaifuDance AI.',
    url: 'https://www.waifudance.com/pricing',
    siteName: 'WaifuDance AI',
    type: 'website',
  },
};

const PLANS: PricingPlanCard[] = [
  { id: 'starter', name: 'Starter', monthly: '$19/mo', annual: '$182/yr', credits: '600 credits per month' },
  { id: 'standard', name: 'Standard', monthly: '$39/mo', annual: '$374/yr', credits: '1,500 credits per month', highlight: true },
  { id: 'pro', name: 'Pro', monthly: '$89/mo', annual: '$854/yr', credits: '4,000 credits per month' },
];

const PACKS: PricingPackCard[] = [
  { id: 'pack-taste', name: 'Taste Pack', price: '$5', credits: '120 credits' },
  { id: 'pack-casual', name: 'Casual Pack', price: '$10', credits: '280 credits' },
  { id: 'pack-regular', name: 'Regular Pack', price: '$25', credits: '750 credits' },
  { id: 'pack-power', name: 'Power Pack', price: '$50', credits: '1,600 credits' },
];

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col">
      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-4 py-12">
          <div className="mb-8">
            <Link
              href="/"
              className="text-primary hover:text-primary-light text-sm mb-4 inline-block"
            >
              ← Back to Home
            </Link>
            <h1 className="text-4xl font-bold mb-2">Pricing</h1>
            <p className="text-gray-400 max-w-2xl">
              Choose a monthly plan with credits that refresh every billing
              period, or top up anytime with a one-time credit pack. Pack
              credits never expire.
            </p>
          </div>

          <PricingPlans plans={PLANS} packs={PACKS} />

          <section aria-labelledby="refunds-heading" className="mb-12">
            <h2 id="refunds-heading" className="text-2xl font-semibold mb-4">
              Refunds and support
            </h2>
            <p className="text-gray-300 leading-relaxed">
              Payment is processed through Creem.io. Credits used for
              successful generations are non-refundable. Credits spent on
              generations that fail due to a technical error on our side are
              automatically restored. Full details are in the{' '}
              <Link href="/terms" className="text-primary hover:underline">
                Terms of Service
              </Link>
              . Questions, billing issues or account problems:{' '}
              <a
                href="mailto:support@waifudance.com"
                className="text-primary hover:underline"
              >
                support@waifudance.com
              </a>
              .
            </p>
          </section>

          <section aria-labelledby="legal-heading">
            <h2 id="legal-heading" className="text-2xl font-semibold mb-4">
              Policies
            </h2>
            <ul className="list-disc list-inside space-y-1 text-gray-300">
              <li>
                <Link href="/terms" className="text-primary hover:underline">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="text-primary hover:underline">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link href="/returns" className="text-primary hover:underline">
                  Returns & Refunds
                </Link>
              </li>
            </ul>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
