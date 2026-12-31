'use client';

import { useState, useEffect } from 'react';
import { X, Check } from 'lucide-react';
import { paymentTiers, payAsYouGoPacks, PaymentTier, freeTrialTier } from '@/lib/payment';
import { videosFor, fmtDollarsPerVideo } from '@/lib/pricing-table';
import { useUser } from '@/hooks/useUser';
import { trackEvent } from '@/lib/analytics';

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTier?: string;
  initialShowPayAsYouGo?: boolean;
}

export default function PaymentModal({ isOpen, onClose, initialTier, initialShowPayAsYouGo }: PaymentModalProps) {
  const { user } = useUser();
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [selectedTier, setSelectedTier] = useState<string>(initialTier || 'standard'); // Default to Standard
  const [showPayAsYouGo, setShowPayAsYouGo] = useState(!!initialShowPayAsYouGo); // Toggle between subscriptions and pay-as-you-go
  const [loadingMethod, setLoadingMethod] = useState<'creem' | 'hashpay' | null>(null);
  const [error, setError] = useState<string>('');

  // Re-sync the preselected plan/tab whenever the modal is opened again —
  // it stays mounted between opens (parents toggle `isOpen`, not unmount),
  // so without this a second open from a different pricing card would
  // still show whatever was selected last time.
  useEffect(() => {
    if (isOpen) {
      setSelectedTier(initialTier || 'standard');
      setShowPayAsYouGo(!!initialShowPayAsYouGo);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialTier, initialShowPayAsYouGo]);

  // Track when payment modal opens
  useEffect(() => {
    if (isOpen) {
      trackEvent('pricing_modal_opened', {
        source: 'payment_modal',
        user_tier: user?.tier || 'free',
      });
    }
  }, [isOpen, user?.tier]);

  // Track plan selection
  useEffect(() => {
    if (isOpen && selectedTier) {
      trackEvent('pricing_plan_selected', {
        plan_id: selectedTier,
        billing_cycle: billingCycle,
        user_tier: user?.tier || 'free',
      });
    }
  }, [selectedTier, billingCycle, isOpen, user?.tier]);

  // Track billing cycle change
  useEffect(() => {
    if (isOpen && billingCycle) {
      trackEvent('pricing_billing_cycle_changed', {
        billing_cycle: billingCycle,
        plan_id: selectedTier,
      });
    }
  }, [billingCycle, isOpen, selectedTier]);

  if (!isOpen) return null;

  const handleCreemCheckout = async () => {
    if (!user?.id) return;
    if (selectedTier === 'free-trial') {
      // Free trial doesn't need checkout - just close modal
      onClose();
      return;
    }
    setLoadingMethod('creem');
    setError('');

    try {
      // Track checkout button click
      const allPlans = [...paymentTiers, ...payAsYouGoPacks];
      const selectedPlan = allPlans.find(t => t.id === selectedTier);
      trackEvent('pricing_checkout_clicked', {
        plan_id: selectedTier,
        plan_name: selectedPlan?.name || selectedTier,
        billing_cycle: showPayAsYouGo ? 'one-time' : billingCycle,
        plan_type: showPayAsYouGo ? 'pay-as-you-go' : 'subscription',
        price: selectedPlan?.price || 0,
        user_tier: user?.tier || 'free',
      });

      // Get auth token
      const { auth } = await import('@/lib/firebase');
      const { getIdToken } = await import('firebase/auth');
      const idToken = auth?.currentUser ? await getIdToken(auth.currentUser) : null;

      if (!idToken) {
        setError('Please sign in to continue');
        setLoadingMethod(null);
        return;
      }

      const billing = showPayAsYouGo ? 'one-time' : billingCycle;
      const response = await fetch(
        `/api/creem/get-checkout-url?userId=${user.id}&planId=${selectedTier}&billing=${billing}`,
        {
          headers: {
            'Authorization': `Bearer ${idToken}`,
          },
        }
      );

      if (response.ok) {
        const data = await response.json();
        if (data.url) {
          window.location.href = data.url;
        } else {
          setError('Failed to get checkout URL. Please try again.');
        }
      } else {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
        setError(errorData.error || errorData.details || 'Failed to connect to payment service');
        console.error('Failed to get Creem checkout URL:', errorData);
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Network error. Please check your connection.';
      setError(errorMessage);
      console.error('Error getting Creem checkout URL:', error);
    } finally {
      setLoadingMethod(null);
    }
  };

  const handleHashPayCheckout = async () => {
    if (!user?.id) return;
    if (selectedTier === 'free-trial') {
      onClose();
      return;
    }
    setLoadingMethod('hashpay');
    setError('');

    try {
      const allPlans = [...paymentTiers, ...payAsYouGoPacks];
      const selectedPlan = allPlans.find(t => t.id === selectedTier);
      trackEvent('pricing_checkout_clicked', {
        plan_id: selectedTier,
        plan_name: selectedPlan?.name || selectedTier,
        billing_cycle: showPayAsYouGo ? 'one-time' : billingCycle,
        plan_type: showPayAsYouGo ? 'pay-as-you-go' : 'subscription',
        price: selectedPlan?.price || 0,
        user_tier: user?.tier || 'free',
        payment_method: 'hashpay_usdt',
      });

      const { auth } = await import('@/lib/firebase');
      const { getIdToken } = await import('firebase/auth');
      const idToken = auth?.currentUser ? await getIdToken(auth.currentUser) : null;

      if (!idToken) {
        setError('Please sign in to continue');
        setLoadingMethod(null);
        return;
      }

      const response = await fetch('/api/pay/hashpay/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          planId: selectedTier,
          billingCycle: showPayAsYouGo ? undefined : billingCycle,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        if (data.checkoutUrl) {
          window.location.href = data.checkoutUrl;
        } else {
          setError('Failed to get checkout URL. Please try again.');
        }
      } else {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
        setError(errorData.error || 'Failed to connect to payment service');
        console.error('Failed to get HashPay checkout URL:', errorData);
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Network error. Please check your connection.';
      setError(errorMessage);
      console.error('Error getting HashPay checkout URL:', error);
    } finally {
      setLoadingMethod(null);
    }
  };

  const getPrice = (tier: PaymentTier) => {
    return billingCycle === 'annual' && tier.annualPrice 
      ? tier.annualPrice 
      : tier.price;
  };

  const getPriceLabel = (tier: PaymentTier) => {
    if (billingCycle === 'annual' && tier.annualPrice) {
      return `$${tier.annualPrice}/year`;
    }
    return `$${tier.price}/month`;
  };

  return (
    <div className="fixed inset-0 bg-black/80 z-50 flex items-start justify-center p-4 pt-10 overflow-y-auto">
      <div className="bg-gray-800 rounded-lg max-w-[90vw] xl:max-w-7xl w-full p-6 pt-8 relative my-8">
        <button
          onClick={onClose}
          className="absolute top-3 right-3 z-10 bg-gray-700 hover:bg-gray-600 text-gray-300 hover:text-white rounded-full p-2 transition-colors shadow-lg"
        >
          <X className="w-5 h-5" />
        </button>
        
        <h2 className="text-2xl font-bold mb-2 text-center pr-8">Choose Your Plan</h2>
        <p className="text-gray-400 text-sm mb-4 text-center">Select a plan that fits your needs</p>

        {/* Toggles Row: Subscription/PAYG + Monthly/Annual in one line */}
        <div className="flex items-center justify-center gap-4 mb-6 flex-wrap">
          <div className="bg-gray-700 rounded-lg p-1 inline-flex gap-1">
            <button
              onClick={() => {
                setShowPayAsYouGo(false);
                setSelectedTier('standard'); // Reset to default
              }}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                !showPayAsYouGo
                  ? 'bg-primary text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Subscriptions
            </button>
            <button
              onClick={() => {
                setShowPayAsYouGo(true);
                setSelectedTier('pack-casual'); // Default to casual pack
              }}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                showPayAsYouGo
                  ? 'bg-primary text-white'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              Pay-As-You-Go
            </button>
          </div>

          {!showPayAsYouGo && (
            <div className="bg-gray-700 rounded-lg p-1 inline-flex gap-1">
              <button
                onClick={() => setBillingCycle('monthly')}
                className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                  billingCycle === 'monthly'
                    ? 'bg-primary text-white'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                Monthly
              </button>
              <button
                onClick={() => setBillingCycle('annual')}
                className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                  billingCycle === 'annual'
                    ? 'bg-primary text-white'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                Annual <span className="text-xs text-green-400">(20% off)</span>
              </button>
            </div>
          )}
        </div>

        {/* Plans Grid */}
        <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 mb-6`}>
          {(showPayAsYouGo ? payAsYouGoPacks : [freeTrialTier, ...paymentTiers]).map((tier) => {
            const isSelected = selectedTier === tier.id;
            const price = getPrice(tier);
            const priceLabel = getPriceLabel(tier);
            const savings = billingCycle === 'annual' && tier.annualPrice 
              ? ((tier.price * 12) - tier.annualPrice).toFixed(0)
              : null;

            return (
              <div
                key={tier.id}
                onClick={() => setSelectedTier(tier.id)}
                className={`bg-gray-700 rounded-lg p-6 border-2 cursor-pointer transition-all ${
                  isSelected
                    ? 'border-primary ring-2 ring-primary/50'
                    : 'border-gray-600 hover:border-gray-500'
                } ${tier.popular ? 'relative' : ''}`}
              >
                {tier.popular && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-primary text-white text-xs font-bold px-3 py-1 rounded-full">
                    MOST POPULAR
                  </div>
                )}

                <h3 className="text-xl font-bold mb-2">{tier.name}</h3>
                <div className="mb-4">
                  <span className="text-3xl font-bold">${price}</span>
                  <span className="text-gray-400 text-sm">
                    {showPayAsYouGo ? ' one-time' : billingCycle === 'annual' ? '/year' : '/month'}
                  </span>
                  {savings && !showPayAsYouGo && (
                    <div className="text-xs text-green-400 mt-1">
                      Save ${savings}/year
                    </div>
                  )}
                </div>

                <div className="mb-4 space-y-2">
                  {/* v6: single credit figure. "~videos" + $/video derived
                      from the single cost table (lib/pricing-table.ts) at
                      the plan's advertised resolution. */}
                  <div className="text-sm text-gray-300">
                    <span className="font-semibold">{tier.credits.toLocaleString()}</span> credits{showPayAsYouGo ? '' : '/month'}
                  </div>
                  {(() => {
                    const res = (tier.videoResolution === '720p' || tier.videoResolution === '720p + 4K upscale' || tier.videoResolution === '4K' || tier.videoResolution === '8K') ? '720p' : '480p';
                    const videos480 = videosFor(tier.credits, '480p');
                    const videos720 = videosFor(tier.credits, '720p');
                    const dpv = fmtDollarsPerVideo(tier.price, tier.credits, res);
                    return (
                      <>
                        <div className="text-sm text-gray-300">
                          ~<span className="font-semibold">{videos480}</span> videos at 480p · ~<span className="font-semibold">{videos720}</span> at 720p
                        </div>
                        {tier.price > 0 && (
                          <div className="text-xs text-gray-400">{dpv} at {res}</div>
                        )}
                      </>
                    );
                  })()}
                  {tier.videoResolution && (
                    <div className="text-xs text-gray-400">
                      {tier.videoResolution} quality
                    </div>
                  )}
                  {tier.generationSpeed && (
                    <div className="text-xs text-gray-400">
                      {tier.generationSpeed} speed
                    </div>
                  )}
                </div>

                <ul className="space-y-2 mb-6">
                  {tier.features.map((feature, index) => (
                    <li key={index} className="flex items-start gap-2 text-sm text-gray-300">
                      <Check className="w-4 h-4 text-primary flex-shrink-0 mt-0.5" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                {isSelected && tier.id !== 'free-trial' && (
                  <div className="bg-primary/20 border border-primary/50 rounded-lg p-2 text-center text-sm text-primary font-semibold">
                    Selected
                  </div>
                )}
                {tier.id === 'free-trial' && (
                  <div className="bg-green-500/20 border border-green-500/50 rounded-lg p-2 text-center text-sm text-green-400 font-semibold">
                    Current Plan
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Checkout Button */}
        {user?.id ? (
          <>
            {error && (
              <div className="mb-4 p-3 bg-red-500/20 border border-red-500/50 rounded-lg">
                <p className="text-red-300 text-sm">{error}</p>
                <p className="text-red-400 text-xs mt-1">
                  Check browser console for details. Make sure environment variables are set in Vercel.
                </p>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                onClick={handleCreemCheckout}
                disabled={loadingMethod !== null}
                className="flex-1 min-w-[200px] bg-primary hover:bg-primary-dark disabled:bg-gray-600 disabled:cursor-not-allowed text-white px-4 py-3 rounded-lg font-semibold transition-colors flex items-center justify-center gap-2"
              >
                {loadingMethod === 'creem' ? (
                  <>
                    <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Redirecting to checkout...
                  </>
                ) : (
                  <>
                    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
                    </svg>
                    {showPayAsYouGo ? 'Buy Credits' : 'Subscribe Now'}
                  </>
                )}
              </button>
              {selectedTier !== 'free-trial' && (
                <button
                  onClick={handleHashPayCheckout}
                  disabled={loadingMethod !== null}
                  className="flex-1 min-w-[200px] bg-gray-700 hover:bg-gray-600 disabled:bg-gray-600 disabled:cursor-not-allowed text-white px-4 py-3 rounded-lg font-semibold transition-colors flex items-center justify-center gap-2 border border-gray-600"
                >
                  {loadingMethod === 'hashpay' ? (
                    <>
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      Redirecting...
                    </>
                  ) : (
                    <>Pay with USDT</>
                  )}
                </button>
              )}
              <button
                onClick={onClose}
                className="px-6 py-3 rounded-lg font-semibold text-gray-400 hover:text-white border border-gray-600 hover:border-gray-500 transition-colors"
              >
                Close
              </button>
            </div>
          </>
        ) : (
          <p className="text-center text-gray-400 text-sm">Please sign in to upgrade</p>
        )}
      </div>
    </div>
  );
}
