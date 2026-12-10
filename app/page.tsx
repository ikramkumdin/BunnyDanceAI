'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { templates } from '@/data/templates';
import { Template, TemplateCategory } from '@/types';
import { Camera, ChevronDown, Download, Loader2, Play, Sparkles } from 'lucide-react';
import Image from 'next/image';
import Layout from '@/components/Layout';
import { useStore } from '@/store/useStore';
import PaymentModal from '@/components/PaymentModal';

import { beautyPrompts } from '@/data/beauty-prompts';
import { useUser } from '@/hooks/useUser';
import { trackEvent } from '@/lib/analytics';
import { saveImage } from '@/lib/firestore';
import { persistMediaUrl } from '@/lib/persist-media';

export default function Home() {
  const router = useRouter();
  const setStoreUploadedImage = useStore((state) => state.setUploadedImage);
  const { user } = useUser();
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<TemplateCategory>('all');
  const [activeTab, setActiveTab] = useState<'trending' | 'my-effect'>('trending');
  const [searchQuery, setSearchQuery] = useState('');
  const [videoUrls, setVideoUrls] = useState<{ [key: string]: string }>({});
  const [showCreditConfirm, setShowCreditConfirm] = useState(false);

  // Random Beauty Generator State
  const [isGeneratingRandom, setIsGeneratingRandom] = useState(false);
  const [randomImageUrl, setRandomImageUrl] = useState<string | null>(null);
  const lastRandomPrompt = useRef<string>('');
  const [randomError, setRandomError] = useState<string | null>(null);
  const activeRandomTaskId = useRef<string | null>(null);

  const handleRandomGenerateClick = () => {
    // Redirect to sign-in if not authenticated
    if (!user || !user.email) {
      trackEvent('random_beauty_redirect_signin', { from: 'home' });
      router.push(`/signin?next=${encodeURIComponent('/')}`);
      return;
    }
    // Check if user has credits — unified pool (v6)
    const totalCredits = (user.credits ?? 0) + (user.paygCredits ?? 0) + (user.imageCredits ?? 0) + (user.videoCredits ?? 0);
    if (totalCredits <= 0) {
      trackEvent('random_beauty_no_credits', { from: 'home' });
      setIsPaymentModalOpen(true);
      return;
    }
    // Show credit confirmation dialog
    setShowCreditConfirm(true);
  };

  const handleRandomGenerate = async () => {
    setShowCreditConfirm(false);

    if (!user || !user.id) return;

    setIsGeneratingRandom(true);
    setRandomError(null);
    setRandomImageUrl(null);

    try {
      const randomPrompt = beautyPrompts[Math.floor(Math.random() * beautyPrompts.length)];
      lastRandomPrompt.current = randomPrompt;

      // Get Firebase Auth token for protected endpoint
      const { auth } = await import('@/lib/firebase');
      const { getIdToken } = await import('firebase/auth');
      const idToken = auth?.currentUser ? await getIdToken(auth.currentUser) : null;

      if (!idToken) {
        router.push(`/signin?next=${encodeURIComponent('/')}`);
        setIsGeneratingRandom(false);
        return;
      }

      const response = await fetch('/api/generate-text-image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({ prompt: randomPrompt, userId: user.id }),
      });

      const data = await response.json();
      if (!response.ok) {
        // If no credits / needs upgrade, open payment modal
        if (response.status === 403 && data.needsUpgrade) {
          trackEvent('random_beauty_no_credits_api', { status: response.status });
          setIsGeneratingRandom(false);
          activeRandomTaskId.current = null;
          setIsPaymentModalOpen(true);
          return;
        }
        // If auth error, redirect to sign-in
        if (response.status === 401 || response.status === 403) {
          trackEvent('random_beauty_unauthorized', { status: response.status });
          router.push(`/signin?next=${encodeURIComponent('/')}`);
          setIsGeneratingRandom(false);
          activeRandomTaskId.current = null;
          return;
        }
        throw new Error(data.error || 'Failed to start generation');
      }
      trackEvent('random_beauty_started', { provider: data.provider || 'kie' });

      const taskId = data.taskId;
      activeRandomTaskId.current = taskId;

      // Polling for image status
      let attempts = 0;
      const maxAttempts = 100; // Increased to ~8 minutes total
      const pollInterval = 5000; // 5 seconds

      const poll = async () => {
        // Stop if task ID changed or generation was cancelled
        if (activeRandomTaskId.current !== taskId) return;

        if (attempts >= maxAttempts) {
          setIsGeneratingRandom(false);
          activeRandomTaskId.current = null;
          setRandomError('Generation is taking a while. Please try again or check back later.');
          return;
        }

        try {
          const pollResp = await fetch(`/api/poll-image-task?taskId=${taskId}&provider=kie`);
          const pollData = await pollResp.json();

          // Double check task ID after fetch
          if (activeRandomTaskId.current !== taskId) return;

          if (pollData.status === 'COMPLETED' || (pollData.status === 'SUCCESS') || (pollData.source === 'cache' && pollData.imageUrl)) {
            setRandomImageUrl(pollData.imageUrl);
            setIsGeneratingRandom(false);
            activeRandomTaskId.current = null;

            // Auto-save to assets — re-host to permanent storage first so the
            // saved URL doesn't expire like the provider's temporary URL.
            if (user?.id && pollData.imageUrl) {
              persistMediaUrl(pollData.imageUrl, 'image', user.id)
                .then((permanentUrl) =>
                  saveImage({
                    userId: user.id,
                    imageUrl: permanentUrl,
                    prompt: lastRandomPrompt.current,
                    source: 'text-to-image',
                    tags: ['photo', 'random-beauty'],
                    type: 'image',
                    createdAt: new Date().toISOString(),
                  })
                )
                .then(() => {
                  console.log('✅ Random beauty image auto-saved to assets');
                })
                .catch((err) => {
                  console.error('❌ Failed to auto-save random beauty image:', err);
                });
            }
          } else if (pollData.status === 'FAILED') {
            throw new Error(pollData.error || 'Generation failed');
          } else {
            attempts++;
            setTimeout(poll, pollInterval);
          }
        } catch (err) {
          if (activeRandomTaskId.current === taskId) {
            setIsGeneratingRandom(false);
            activeRandomTaskId.current = null;
            setRandomError(err instanceof Error ? err.message : 'Polling failed');
          }
        }
      };

      poll();
    } catch (err) {
      setIsGeneratingRandom(false);
      activeRandomTaskId.current = null;
      setRandomError(err instanceof Error ? err.message : 'Failed to generate image');
    }
  };

  const handleDownload = async (url: string) => {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `waifudance-beauty-${Date.now()}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
      console.error('Download failed:', err);
      window.open(url, '_blank');
    }
  };

  const handleUseForVideo = (url: string) => {
    setStoreUploadedImage(url);
    router.push('/generate');
  };

  const filteredTemplates = templates.filter((template) => {
    // Filter out hidden templates
    if (template.isHidden) return false;

    // Filter by category (if not 'all')
    if (selectedCategory && selectedCategory !== 'all') {
      if (template.category !== selectedCategory) return false;
    }

    // Filter by search query
    if (searchQuery) {
      const matchesSearch = template.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        template.description.toLowerCase().includes(searchQuery.toLowerCase());
      if (!matchesSearch) return false;
    }
    return true;
  });

  const topChoiceTemplates = filteredTemplates.slice(0, 5);

  // Get signed URLs for all template videos
  useEffect(() => {
    const fetchSignedUrls = async () => {
      const urls: { [key: string]: string } = {};
      for (const template of templates) {
        if (template.previewVideo) {
          try {
            // Get signed URL for the video (works for both public and private files)
            const signedResponse = await fetch(`/api/get-signed-url?path=${encodeURIComponent(template.previewVideo)}`);
            if (signedResponse.ok) {
              const data = await signedResponse.json();
              urls[template.id] = data.url;
            } else {
              // Fallback to direct URL if signed URL fails
              urls[template.id] = template.previewVideo;
            }
          } catch (error) {
            // Fallback to direct URL on error
            console.warn('Error getting signed URL for', template.id, 'using direct URL');
            urls[template.id] = template.previewVideo;
          }
        }
      }
      setVideoUrls(urls);
    };

    fetchSignedUrls();
  }, []);

  const handleAnimatePhoto = () => {
    router.push('/generate');
  };

  const handleTemplateClick = (template: Template) => {
    router.push(`/generate?template=${template.id}`);
  };

  const handleApplyToMyPicture = (template: Template) => {
    // If not signed in, redirect to sign-in
    if (!user || !user.email) {
      trackEvent('apply_redirect_signin', { template: template.id });
      router.push(`/signin?next=${encodeURIComponent(`/generate?template=${template.id}`)}`);
      return;
    }
    // If user has credits, go directly to generate page with template (v6 unified pool)
    const totalCredits = (user.credits ?? 0) + (user.paygCredits ?? 0) + (user.imageCredits ?? 0) + (user.videoCredits ?? 0);
    if (totalCredits > 0) {
      trackEvent('apply_to_picture', { template: template.id });
      router.push(`/generate?template=${template.id}`);
    } else {
      // No credits — show payment modal
      trackEvent('apply_no_credits', { template: template.id });
      setIsPaymentModalOpen(true);
    }
  };

  return (
    <Layout onSearch={(query) => setSearchQuery(query)}>
      <div className="flex flex-col gap-8 sm:gap-12 p-4 sm:p-6 max-w-7xl mx-auto">
        {/* HERO Section */}
        <section className="flex flex-col gap-6 text-center py-12 border-b border-gray-800">
          <h1 className="text-2xl sm:text-3xl md:text-4xl lg:text-6xl font-bold text-white bg-gradient-to-r from-primary via-purple-400 to-accent bg-clip-text text-transparent px-4">
            WaifuDance AI: Instant AI Dance Video Generator
          </h1>
          <p className="text-gray-300 text-sm sm:text-base md:text-lg lg:text-xl max-w-4xl mx-auto leading-relaxed px-4">
            Upload a photo and turn it into a fun AI dance video in seconds. Choose from trending dance templates and effects,
            and create eye-catching clips made for TikTok, Reels, and Shorts. Anime fans can bring their favorite characters to the dance floor, too.
          </p>
          <div className="flex flex-col sm:flex-row justify-center items-center gap-4 mt-4">
            <button
              onClick={handleAnimatePhoto}
              className="flex items-center gap-3 bg-primary hover:bg-primary-dark text-white px-10 py-5 rounded-full transition-all hover:scale-105 font-bold shadow-xl shadow-primary/25 text-lg w-full sm:w-auto justify-center"
            >
              <Camera className="w-6 h-6" />
              <span>Upload Photo Now</span>
            </button>
            <button
              onClick={handleRandomGenerateClick}
              disabled={isGeneratingRandom}
              className="flex items-center gap-3 bg-gray-900 border border-gray-700 hover:border-primary/50 text-white px-10 py-5 rounded-full transition-all hover:scale-105 font-bold shadow-xl text-lg disabled:opacity-50 disabled:cursor-not-allowed w-full sm:w-auto justify-center"
            >
              {isGeneratingRandom ? (
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
              ) : (
                <Sparkles className="w-6 h-6 text-primary" />
              )}
              <span>Random Beauty Picture</span>
            </button>
          </div>

          {/* Randomly Generated Image Result */}
          {(randomImageUrl || isGeneratingRandom || randomError) && (
            <div className="mt-8 flex flex-col items-center">
              <div className="relative aspect-[2/3] w-full max-w-64 sm:max-w-80 mx-auto bg-gray-900 rounded-2xl overflow-hidden border-2 border-dashed border-gray-800 flex items-center justify-center group shadow-2xl">
                {isGeneratingRandom && (
                  <div className="flex flex-col items-center gap-3 p-4 text-center">
                    <Loader2 className="w-10 h-10 animate-spin text-primary" />
                    <p className="text-gray-400 font-medium">Creating masterpiece...</p>
                    <p className="text-gray-500 text-xs px-4">We are processing your unique beauty request. This usually takes 30-60 seconds.</p>
                  </div>
                )}
                {randomError && (
                  <div className="p-6 text-center">
                    <p className="text-red-400 mb-2 font-semibold">Error</p>
                    <p className="text-gray-500 text-sm">{randomError}</p>
                    <button onClick={handleRandomGenerate} className="mt-4 text-primary font-bold hover:underline">Try Again</button>
                  </div>
                )}
                {randomImageUrl && (
                  <>
                    <Image
                      src={randomImageUrl}
                      alt="Random beauty"
                      fill
                      sizes="(max-width: 768px) 100vw, 400px"
                      className="object-cover group-hover:scale-105 transition-transform duration-700"
                    />
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-4 backdrop-blur-sm">
                      <button
                        onClick={() => handleUseForVideo(randomImageUrl)}
                        className="bg-primary hover:bg-primary-dark text-white px-6 py-3 rounded-full flex items-center gap-2 font-bold shadow-lg transform translate-y-4 group-hover:translate-y-0 transition-all duration-300"
                      >
                        <Play className="w-5 h-5 fill-current" />
                        Use for Video
                      </button>
                      <button
                        onClick={() => handleDownload(randomImageUrl)}
                        className="bg-white/10 hover:bg-white/20 text-white px-6 py-3 rounded-full flex items-center gap-2 font-bold border border-white/20 transform translate-y-4 group-hover:translate-y-2 transition-all duration-300"
                      >
                        <Download className="w-5 h-5" />
                        Download
                      </button>
                    </div>
                  </>
                )}
              </div>
              {randomImageUrl && !isGeneratingRandom && (
                <p className="mt-4 text-gray-400 text-sm animate-pulse flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-primary" />
                  Like it? Use it for your next dance video!
                </p>
              )}
            </div>
          )}
        </section>

        {/* TRENDING EFFECTS Header */}
        <div className="flex flex-col gap-2 px-2 sm:px-0">
          <h2 className="text-2xl sm:text-3xl font-bold text-white">Trending Dance Effects</h2>
          <p className="text-gray-400 text-base sm:text-lg">Select a trending effect to create your viral dance animation.</p>
        </div>

        {/* Featured Effects Grid — featured templates kept in sync with
            the dance-video, non-sexualized subset of the catalog so
            preview videos on the landing page stay on-brand for a
            general-audience payments review. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {[
            templates.find(t => t.id === 'shimmy-shake'),
            templates.find(t => t.id === 'magical-girl-warrior'),
            templates.find(t => t.id === 'sparkling-eye-wink')
          ].filter(Boolean).map((template) => (
            <div
              key={template!.id}
              onClick={() => handleTemplateClick(template!)}
              onMouseEnter={(e) => {
                const video = e.currentTarget.querySelector('video');
                if (video) video.play().catch(err => console.log('Play failed:', err));
              }}
              onMouseLeave={(e) => {
                const video = e.currentTarget.querySelector('video');
                if (video) {
                  video.pause();
                  video.currentTime = 0;
                }
              }}
              className="bg-gray-900/50 rounded-2xl border border-gray-800 overflow-hidden group hover:border-primary/50 transition-all cursor-pointer"
            >
              <div className="relative aspect-video">
                {template!.previewVideo ? (
                  <video
                    src={videoUrls[template!.id] || template!.previewVideo}
                    className="w-full h-full object-cover"
                    muted
                    loop
                    playsInline
                  />
                ) : (
                  <div className="w-full h-full bg-gray-800 flex items-center justify-center">
                    <span className="text-gray-500">Preview Coming Soon</span>
                  </div>
                )}
                <div className="absolute inset-0 bg-black/20 group-hover:bg-black/0 transition-colors" />
                <div className="absolute top-3 right-3 bg-primary/90 text-white text-[10px] font-bold px-2 py-1 rounded-full uppercase tracking-wider">
                  HOT
                </div>
              </div>
              <div className="p-4 sm:p-6 flex flex-col gap-2 sm:gap-3">
                <h3 className="text-lg sm:text-xl font-bold text-white group-hover:text-primary transition-colors flex items-center gap-2">
                  {template!.name}
                  <Sparkles className="w-3 h-3 sm:w-4 sm:h-4 text-primary" />
                </h3>
                <p className="text-gray-400 text-xs sm:text-sm leading-relaxed line-clamp-2">
                  {template!.description}
                </p>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleApplyToMyPicture(template!);
                  }}
                  className="w-full mt-2 sm:mt-3 bg-primary hover:bg-primary-dark text-white font-bold py-2 sm:py-3 rounded-full flex items-center justify-center gap-1 sm:gap-2 shadow-lg transition-all active:scale-95 text-sm sm:text-base"
                >
                  <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 fill-white" />
                  <span className="hidden sm:inline">{template!.id === 'kneel-and-crawl' ? 'Upgrade to Apply' : 'Apply to my picture'}</span>
                  <span className="sm:hidden">{template!.id === 'kneel-and-crawl' ? 'Upgrade' : 'Apply'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* TRENDING / MY EFFECT Tabs */}
        <div className="flex gap-2 sm:gap-4 border-b border-gray-800 pb-2 overflow-x-auto">
          <button
            onClick={() => setActiveTab('trending')}
            className={`px-3 sm:px-4 py-1.5 sm:py-2 font-semibold transition-colors text-sm sm:text-base whitespace-nowrap ${activeTab === 'trending'
              ? 'text-primary border-b-2 border-primary'
              : 'text-gray-400 hover:text-white'
              }`}
          >
            TRENDING
          </button>
          <button
            onClick={() => setActiveTab('my-effect')}
            className={`px-3 sm:px-4 py-1.5 sm:py-2 font-semibold transition-colors text-sm sm:text-base whitespace-nowrap ${activeTab === 'my-effect'
              ? 'text-primary border-b-2 border-primary'
              : 'text-gray-400 hover:text-white'
              }`}
          >
            MY EFFECT
          </button>
        </div>

        <PaymentModal
          isOpen={isPaymentModalOpen}
          onClose={() => setIsPaymentModalOpen(false)}
        />

        {/* Credit Consumption Confirmation Dialog */}
        {showCreditConfirm && (
          <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4">
            <div className="bg-gray-800 rounded-2xl max-w-sm w-full p-6 border border-gray-700 shadow-2xl">
              <h3 className="text-lg font-bold text-white mb-3">Generate Random Beauty</h3>
              <p className="text-gray-400 text-sm mb-2">
                This will consume credits from your account. The generated image will be saved to your assets page.
              </p>
              <p className="text-primary text-sm font-semibold mb-5">
                Cost: ~10 credits (480p image)
              </p>
              <div className="flex gap-3">
                <button
                  onClick={handleRandomGenerate}
                  className="flex-1 bg-primary hover:bg-primary-dark text-white py-2.5 rounded-full font-bold transition-colors flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  Generate
                </button>
                <button
                  onClick={() => setShowCreditConfirm(false)}
                  className="flex-1 border border-gray-600 text-gray-300 hover:text-white hover:border-gray-500 py-2.5 rounded-full font-semibold transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Category Filter Buttons */}
        <div className="flex gap-2 flex-wrap overflow-x-auto pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
          {[
            { label: 'All', value: 'all' as TemplateCategory },
            { label: 'For You', value: 'for-you' as TemplateCategory },
            { label: 'Sway', value: 'sway' as TemplateCategory },
            { label: 'Shimmy', value: 'shimmy' as TemplateCategory },
            { label: 'Peach', value: 'peach' as TemplateCategory },
            { label: 'Halloween', value: 'halloween' as TemplateCategory },
            { label: 'Playful', value: 'playful' as TemplateCategory },
            { label: 'Fright Zone', value: 'fright-zone' as TemplateCategory },
          ].map((cat) => (
            <button
              key={cat.value}
              onClick={() => setSelectedCategory(cat.value)}
              className={`px-3 sm:px-4 py-1.5 sm:py-2 rounded-full transition-colors text-xs sm:text-sm whitespace-nowrap ${selectedCategory === cat.value
                ? 'bg-primary text-white'
                : 'bg-gray-800 text-gray-400 hover:text-white hover:bg-gray-700'
                }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Template Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
          {filteredTemplates.map((template) => {
            const isTopChoice = topChoiceTemplates.includes(template);
            return (
              <div
                key={template.id}
                onClick={() => handleTemplateClick(template)}
                onMouseEnter={(e) => {
                  const video = e.currentTarget.querySelector('video');
                  if (video) video.play().catch(err => console.log('Play failed:', err));
                }}
                onMouseLeave={(e) => {
                  const video = e.currentTarget.querySelector('video');
                  if (video) {
                    video.pause();
                    video.currentTime = 0;
                  }
                }}
                className="relative aspect-[9/16] bg-gray-800 rounded-lg overflow-hidden cursor-pointer hover:scale-105 transition-transform group"
              >
                {template.previewVideo && videoUrls[template.id] ? (
                  <video
                    key={template.id}
                    src={videoUrls[template.id]}
                    className="w-full h-full object-cover"
                    muted
                    loop
                    playsInline
                    preload="metadata"
                    onError={(e) => {
                      console.error('Video failed to load:', template.id, e.currentTarget.src);
                      // Try fallback to original URL if signed URL fails
                      if (template.previewVideo && e.currentTarget.src !== template.previewVideo) {
                        e.currentTarget.src = template.previewVideo;
                      }
                    }}
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-gray-700 to-gray-900 flex items-center justify-center">
                    <span className="text-gray-500 text-xs text-center px-2">
                      {template.name}
                    </span>
                  </div>
                )}

                {/* Top Choice Badge */}
                {isTopChoice && (
                  <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent p-2">
                    <div className="text-primary text-xs font-semibold">Top Choice</div>
                    <div className="text-white text-sm font-bold">{template.name}</div>
                  </div>
                )}

                {/* Template Name Overlay (if not top choice) */}
                {!isTopChoice && (
                  <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/60 to-transparent p-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="text-white text-sm font-semibold">{template.name}</div>
                  </div>
                )}

                {/* Apply/Upgrade Hover Button */}
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center p-4 backdrop-blur-[2px]">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleApplyToMyPicture(template);
                    }}
                    className="bg-primary hover:bg-primary-dark text-white text-xs font-bold py-3 px-4 rounded-full flex items-center gap-2 shadow-2xl transform translate-y-4 group-hover:translate-y-0 transition-all duration-300"
                  >
                    <Sparkles className="w-4 h-4 fill-white" />
                    {template.isPremium ? 'Upgrade to Apply' : 'Apply to my picture'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Audience-Specific Sections */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8 py-8 sm:py-12 border-t border-gray-800">
          <section className="bg-gray-900/40 p-6 sm:p-8 md:p-10 rounded-2xl sm:rounded-3xl border border-gray-800/50 backdrop-blur-sm">
            <h2 className="text-2xl sm:text-3xl font-bold text-primary mb-4 sm:mb-6">For Creators: Fast Viral Content</h2>
            <ul className="space-y-3 sm:space-y-4 text-gray-300 text-base sm:text-lg">
              <li className="flex gap-4 items-start">
                <span className="text-primary text-xl">✨</span>
                <span>Generate TikTok-ready dance videos from your photos in seconds.</span>
              </li>
              <li className="flex gap-4 items-start">
                <span className="text-primary text-xl">✨</span>
                <span>Post fresh clips every day to boost engagement and keep followers coming back.</span>
              </li>
              <li className="flex gap-4 items-start">
                <span className="text-primary text-xl">✨</span>
                <span>Easy sharing to Instagram, TikTok, and YouTube Shorts.</span>
              </li>
            </ul>
          </section>

          <section className="bg-gray-900/40 p-6 sm:p-8 md:p-10 rounded-2xl sm:rounded-3xl border border-gray-800/50 backdrop-blur-sm">
            <h2 className="text-2xl sm:text-3xl font-bold text-purple-400 mb-4 sm:mb-6">For Anime Fans: Bring Your Waifu to Life</h2>
            <p className="text-gray-300 text-base sm:text-lg leading-relaxed">
              Animate your favorite anime characters with lively dance moves.
              Our AI is specifically optimized for anime styles, turning static art into smooth, high-quality dance animations.
              Build your own collection of dance clips and share them anywhere.
            </p>
          </section>
        </div>

        {/* FAQ Section */}
        <section className="flex flex-col gap-6 sm:gap-8 py-8 sm:py-12 border-t border-gray-800 px-2 sm:px-0">
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold text-white text-center">FAQs: AI Dance Video Creation</h2>
          <div className="grid gap-6 max-w-4xl mx-auto w-full">
            <details className="group bg-gray-900/50 rounded-xl sm:rounded-2xl border border-gray-800 p-4 sm:p-6 cursor-pointer hover:border-primary/50 transition-colors">
              <summary className="flex justify-between items-center text-base sm:text-lg md:text-xl font-bold text-white list-none gap-2">
                How do I create a dance video?
                <ChevronDown className="w-6 h-6 group-open:rotate-180 transition-transform text-primary" />
              </summary>
              <div className="mt-4 sm:mt-6 text-gray-400 text-sm sm:text-base md:text-lg leading-relaxed">
                Upload your photo, select a dance template from our trending library, and hit generate.
                Our AI handles the animation and delivers a ready-to-post video for TikTok, Instagram, or YouTube Shorts.
              </div>
            </details>

            <details className="group bg-gray-900/50 rounded-xl sm:rounded-2xl border border-gray-800 p-4 sm:p-6 cursor-pointer hover:border-primary/50 transition-colors">
              <summary className="flex justify-between items-center text-base sm:text-lg md:text-xl font-bold text-white list-none gap-2">
                Can I animate anime characters?
                <ChevronDown className="w-6 h-6 group-open:rotate-180 transition-transform text-purple-400" />
              </summary>
              <div className="mt-4 sm:mt-6 text-gray-400 text-sm sm:text-base md:text-lg leading-relaxed">
                Yes. WaifuDance AI supports both real-life photos and diverse anime styles.
                Whether it&apos;s a fan-art piece or an official character shot, our AI captures the aesthetic and turns it into a fluid dance animation.
              </div>
            </details>

            <details className="group bg-gray-900/50 rounded-xl sm:rounded-2xl border border-gray-800 p-4 sm:p-6 cursor-pointer hover:border-primary/50 transition-colors">
              <summary className="flex justify-between items-center text-base sm:text-lg md:text-xl font-bold text-white list-none gap-2">
                How long does it take to generate a video?
                <ChevronDown className="w-6 h-6 group-open:rotate-180 transition-transform text-accent" />
              </summary>
              <div className="mt-4 sm:mt-6 text-gray-400 text-sm sm:text-base md:text-lg leading-relaxed">
                Most dance videos are generated in under 30 seconds. We prioritize both speed and quality so you can create content at the pace of your creativity.
              </div>
            </details>

            <details className="group bg-gray-900/50 rounded-xl sm:rounded-2xl border border-gray-800 p-4 sm:p-6 cursor-pointer hover:border-primary/50 transition-colors">
              <summary className="flex justify-between items-center text-base sm:text-lg md:text-xl font-bold text-white list-none gap-2">
                What photos can I upload?
                <ChevronDown className="w-6 h-6 group-open:rotate-180 transition-transform text-primary" />
              </summary>
              <div className="mt-4 sm:mt-6 text-gray-400 text-sm sm:text-base md:text-lg leading-relaxed">
                Only upload photos you own or have the right to use. Every generation is screened by automated content moderation, and content that violates our usage policy is blocked.
              </div>
            </details>
          </div>
        </section>
      </div>
    </Layout>
  );
}
