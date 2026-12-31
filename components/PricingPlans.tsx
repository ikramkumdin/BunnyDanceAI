'use client';

import { useState } from 'react';
import PaymentModal from '@/components/PaymentModal';

export interface PricingPlanCard {
  id: string;
  name: string;
  monthly: string;
  annual: string;
  credits: string;
  highlight?: boolean;
}

export interface PricingPackCard {
  id: string;
  name: string;
  price: string;
  credits: string;
}

export default function PricingPlans({
  plans,
  packs,
}: {
  plans: PricingPlanCard[];
  packs: PricingPackCard[];
}) {
  const [modalState, setModalState] = useState<{ open: boolean; tier: string; isPack: boolean }>({
    open: false,
    tier: 'standard',
    isPack: false,
  });

  const openFor = (tier: string, isPack: boolean) => setModalState({ open: true, tier, isPack });
  const close = () => setModalState((s) => ({ ...s, open: false }));

  return (
    <>
      <section aria-labelledby="plans-heading" className="mb-12">
        <h2 id="plans-heading" className="text-2xl font-semibold mb-6">
          Monthly plans
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
          {plans.map((p) => (
            <div
              key={p.id}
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
              <button
                onClick={() => openFor(p.id, false)}
                className="mt-2 bg-primary hover:bg-primary-dark text-white px-4 py-2 rounded-lg font-semibold transition-colors"
              >
                Subscribe
              </button>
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
          {packs.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl border border-gray-800 bg-gray-900/40 p-5 flex flex-col gap-2"
            >
              <h3 className="text-lg font-bold">{p.name}</h3>
              <div className="text-2xl font-bold text-white">{p.price}</div>
              <div className="text-sm text-gray-400">{p.credits}</div>
              <button
                onClick={() => openFor(p.id, true)}
                className="mt-2 bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded-lg font-semibold transition-colors border border-gray-600"
              >
                Buy Credits
              </button>
            </div>
          ))}
        </div>
        <p className="text-sm text-gray-400 mt-4">
          Credits from one-time packs never expire. Packs are a good fit
          for occasional use or for topping up a monthly plan.
        </p>
      </section>

      <PaymentModal
        isOpen={modalState.open}
        onClose={close}
        initialTier={modalState.tier}
        initialShowPayAsYouGo={modalState.isPack}
      />
    </>
  );
}
