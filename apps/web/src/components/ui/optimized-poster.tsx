"use client";

import { mediaImageSrc } from "@/utils/media-image";
import Image from "next/image";
import { useState } from "react";
import { Film, Tv, ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface OptimizedPosterProps {
  src?: string | null;
  alt: string;
  title: string;
  type?: 'movie' | 'show' | 'music';
  className?: string;
  priority?: boolean;
  /** Smaller fallback icon and tighter tile for dense grids (e.g. library browse). */
  compact?: boolean;
  /** Ask the server for a copy about this wide (px) instead of the full-size artwork. */
  imageWidth?: number;
}

export function OptimizedPoster({ 
  src: rawSrc, 
  alt, 
  title, 
  type = 'movie', 
  className,
  priority = false,
  compact = false,
  imageWidth,
}: OptimizedPosterProps) {
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);

  const getIcon = () => {
    switch (type) {
      case 'show': return Tv;
      case 'movie': return Film;
      default: return ImageIcon;
    }
  };

  const Icon = getIcon();
  const src = mediaImageSrc(rawSrc, imageWidth);

  // If no src is provided, show fallback immediately
  if (!src) {
    return (
      <div className={cn(
        "relative w-full aspect-[2/3] bg-muted rounded-md overflow-hidden group border-2 border-dashed border-gray-300 flex flex-col items-center justify-center",
        className
      )}>
        <Icon className={cn(compact ? "w-8 h-8 mb-1" : "w-12 h-12 mb-2", "text-gray-400")} />
        <div className={cn("text-gray-500 text-center px-2", compact ? "text-[10px]" : "text-xs")}>
          No Image Available
        </div>
      </div>
    );
  }

  return (
    <div className={cn(
      "relative w-full aspect-[2/3] bg-muted rounded-md overflow-hidden group",
      className
    )}>
      {/* Next.js optimized image */}
      <Image
        src={src}
        alt={alt}
        fill
        priority={priority}
        className={cn(
          "object-cover transition-all duration-300 group-hover:scale-105",
          isLoaded ? "opacity-100" : "opacity-0"
        )}
        onLoad={() => {
          setIsLoaded(true);
        }}
        onError={() => {
          setHasError(true);
        }}
        sizes={
          compact
            ? "(max-width: 640px) 33vw, (max-width: 1024px) 20vw, 150px"
            : "(max-width: 768px) 50vw, (max-width: 1200px) 33vw, 25vw"
        }
        unoptimized={src.startsWith('/images/') || src.includes('plex.direct') || src.includes('192.168') || src.includes('127.0.0.1') || src.includes('localhost')}
      />

      {/* Loading state */}
      {!isLoaded && !hasError && (
        <div className="absolute inset-0 bg-gray-200 animate-pulse flex items-center justify-center">
          <div className="text-xs text-gray-500">Loading...</div>
        </div>
      )}

      {/* Error fallback */}
      {hasError && (
        <div className="absolute inset-0 bg-gray-100 border-2 border-dashed border-gray-300 flex flex-col items-center justify-center">
          <Icon className={cn(compact ? "w-8 h-8 mb-1" : "w-12 h-12 mb-2", "text-gray-400")} />
          <div className={cn("text-gray-500 text-center px-2", compact ? "text-[10px]" : "text-xs")}>
            Failed to Load Image
          </div>
        </div>
      )}

      {/* Hover overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none" />
    </div>
  );
} 