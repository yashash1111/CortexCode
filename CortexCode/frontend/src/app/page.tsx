'use client';

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import BackgroundVideo from "../components/BackgroundVideo";
import UserAvatarDropdown from "../components/UserAvatarDropdown";
import WorkspaceLoader from "@/features/workspace/WorkspaceLoader";
import { useAuth } from "@/providers/AuthProvider";
import Link from "next/link";
import { Sparkles, ArrowRight } from "lucide-react";

export default function Home() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) {
      router.replace("/workspace");
    }
  }, [loading, user, router]);

  if (!loading && user) {
    return <WorkspaceLoader message="Redirecting to Workspace..." />;
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-between relative overflow-hidden text-[#F8FAFC] font-sans px-4 sm:px-6 py-6 sm:py-8">
      <BackgroundVideo variant="home" />

      {/* Top Floating Navbar */}
      <header className="w-full max-w-6xl flex flex-wrap items-center justify-between gap-2 sm:gap-3 z-20 animate-nav-enter">
        <Link href="/" className="flex items-center gap-2.5 sm:gap-3 group cursor-pointer shrink-0">
          <img
            src="/logo.jpg"
            alt="CortexCode Logo"
            className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl border border-white/15 shadow-sm group-hover:scale-105 group-hover:border-[#38BDF8]/50 transition-all duration-300 object-cover"
          />
          <span className="text-lg sm:text-2xl font-black tracking-tight text-[#F8FAFC] whitespace-nowrap">
            CortexCode
          </span>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {!loading && user ? (
            <>
              <Link
                href="/workspace"
                className="text-xs sm:text-sm font-semibold text-[#F8FAFC] transition-all px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] border border-[#38BDF8]/25 shadow-sm whitespace-nowrap"
              >
                Open Workspace
              </Link>
              <UserAvatarDropdown variant="home" />
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="text-xs sm:text-sm font-semibold text-[#F8FAFC] transition-all px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-full bg-[#0F172A]/65 hover:bg-[#1E293B]/85 border border-white/15 backdrop-blur-md whitespace-nowrap"
              >
                Sign In
              </Link>
              <Link
                href="/register"
                className="px-4 sm:px-5 py-1.5 sm:py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-[#F8FAFC] rounded-full text-xs sm:text-sm font-bold transition-all duration-200 shadow-[0_0_20px_rgba(37,99,235,0.35)] hover:shadow-[0_0_24px_rgba(37,99,235,0.55)] border border-[#38BDF8]/25 whitespace-nowrap"
              >
                Get Started
              </Link>
            </>
          )}
        </div>
      </header>

      {/* Main Hero Section */}
      <main className="z-10 flex flex-col items-center text-center max-w-4xl w-full my-auto py-8 sm:py-10">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#0F172A]/80 border border-[#38BDF8]/25 text-xs md:text-sm font-semibold text-[#E2E8F0] mb-7 sm:mb-8 backdrop-blur-xl shadow-sm cursor-default animate-hero-1">
          <Sparkles size={15} className="text-[#38BDF8]" />
          <span>Next-Gen AI Developer Workspace</span>
        </div>

        <h1 className="text-4xl sm:text-6xl md:text-7xl lg:text-8xl font-black tracking-tight leading-[1.06] mb-6 sm:mb-8 text-[#F8FAFC] drop-shadow-[0_4px_24px_rgba(11,18,32,0.8)] animate-hero-2">
          <span>The Ultimate</span>
          <br />
          <span className="bg-gradient-to-r from-[#38BDF8] via-[#60A5FA] to-[#2563EB] bg-clip-text text-transparent animate-gradient-text">
            AI Developer
          </span>
          <br />
          <span>Workspace</span>
        </h1>

        <p className="text-base sm:text-lg md:text-xl text-[#F8FAFC] max-w-2xl font-medium leading-relaxed mb-9 sm:mb-10 drop-shadow-[0_2px_10px_rgba(11,18,32,0.9)] animate-hero-3">
          Context-aware AI for your codebase. Ask complex questions, detect critical security bugs, and review pull requests instantly.
        </p>

        <div className="flex flex-col sm:flex-row gap-3.5 sm:gap-4 w-full sm:w-auto animate-hero-4">
          <Link
            href="/login"
            className="group flex items-center justify-center gap-3 px-8 py-3.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-[#F8FAFC] rounded-full font-bold text-base transition-all duration-200 shadow-[0_8px_28px_rgba(37,99,235,0.4)] hover:shadow-[0_10px_32px_rgba(37,99,235,0.6)] border border-[#38BDF8]/25"
          >
            <span>Sign In Now</span>
            <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform duration-200" />
          </Link>
        </div>
      </main>

      {/* Footer */}
      <footer className="z-10 px-4 py-1.5 rounded-full bg-[#0B1220]/60 border border-white/10 backdrop-blur-md text-[#E2E8F0] text-xs font-medium tracking-wider animate-hero-5">
        © {new Date().getFullYear()} CortexCode. All rights reserved.
      </footer>
    </div>
  );
}
