/** The logo this shares with the As-Built apps. Drawn by As-Built's docs/brand/render_app_icon.py --web. */
export function Logo({ className = "h-8 w-8" }: { className?: string }) {
  return <img src="/logo.png" alt="" width={192} height={192} className={`shrink-0 rounded-[22%] ${className}`} />;
}
