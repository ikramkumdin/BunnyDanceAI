import type { Metadata } from 'next';
import Link from 'next/link';
import Footer from '@/components/Footer';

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

interface Plan {
  name: string;
  monthly: string;
  annual: string;
  credits: string;
  highlight?: boolean;
}

const PLANS: Plan[] = [
  { name: 'Starter', monthly: '$19/mo', annual: '$182/yr', credits: '600 credits per month' },
  { name: 'Standard', monthly: '$39/mo', annual: '$374/yr', credits: '1,500 credits per month', highlight: true },
  { name: 'Pro', monthly: '$89/mo', annual: '$854/yr', credits: '4,000 credits per month' },
];

interface Pack {
  name: string;
  price: string;
  credits: string;
}

const PACKS: Pack[] = [
  { name: 'Taste Pack', price: '$5', credits: '120 credits' },
  { name: 'Casual Pack', price: '$10', credits: '280 credits' },
  { name: 'Regular Pack', price: '$25', credits: '750 credits' },
  { name: 'Power Pack', price: '$50', credits: '1,600 credits' },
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

          <section aria-labelledby="plans-heading" className="mb-12">
            <h2 id="plans-heading" className="text-2xl font-semibold mb-6">
              Monthly plans
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
              {PLANS.map((p) => (
                <div
                  key={p.name}
                  className={`rounded-2xl border p-6 flex flex-col gap-3 bg-gray-900/40 backdrop-blur-sm ${
                    p.highlight
                      ? 'border-primary/60 ring-1 ring-primary/40'
                      : 'border-gray-800'
                  }`}
                >
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-xl font-bold">{p.name}</h3>
                    {p.highlight ? (
                      <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                        Popular
                      </span>
                    ) : null}
                  </div>
                  <div className="text-3xl font-bold text-white">{p.monthly}</div>
                  <div className="text-sm text-gray-400">or {p.annual}</div>
                  <div className="h-px bg-gray-800 my-2" />
                  <div className="text-base text-gray-200">{p.credits}</div>
                </div>
              ))}
            </div>
            <p className="text-sm text-gray-400 mt-4">
              Subscription credits are granted at the start of each billing
              period and reset at the end of the period.
            </p>
          </section>

          <section aria-labelledby="packs-heading" className="mb-12">
            <h2 id="packs-heading" className="text-2xl font-semibold mb-6">
              One-time credit packs
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6">
              {PACKS.map((p) => (
                <div
                  key={p.name}
                  className="rounded-2xl border border-gray-800 bg-gray-900/40 p-5 flex flex-col gap-2"
                >
                  <h3 className="text-lg font-bold">{p.name}</h3>
                  <div className="text-2xl font-bold text-white">{p.price}</div>
                  <div className="text-sm text-gray-400">{p.credits}</div>
                </div>
              ))}
            </div>
            <p className="text-sm text-gray-400 mt-4">
              Credits from one-time packs never expire. Packs are a good fit
              for occasional use or for topping up a monthly plan.
            </p>
          </section>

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
