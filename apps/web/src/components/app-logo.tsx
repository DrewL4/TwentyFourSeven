import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";
import {
  APP_HEADER_LOGO_DARK,
  APP_HEADER_LOGO_LIGHT,
  APP_LOGIN_LOGO_DARK,
  APP_LOGIN_LOGO_LIGHT,
  APP_MARK_DARK,
  APP_MARK_LIGHT,
  PRODUCT_NAME,
} from "@/lib/brand";

export {
  PRODUCT_NAME,
  PRODUCT_SHORT_NAME,
  PRODUCT_TAGLINE,
  PRODUCT_DESCRIPTION,
  APP_LOGIN_LOGO_DARK,
  APP_LOGIN_LOGO_LIGHT,
  APP_HEADER_LOGO_DARK,
  APP_HEADER_LOGO_LIGHT,
  APP_MARK_DARK,
  APP_MARK_LIGHT,
} from "@/lib/brand";

const markSizeConfig = {
  sm: { className: "h-8 w-8", pixels: 32 },
  md: { className: "h-12 w-12", pixels: 48 },
  lg: { className: "h-24 w-24", pixels: 96 },
} as const;

export type AppLogoSize = keyof typeof markSizeConfig;
export type AppLogoVariant = "mark" | "header" | "login";

interface ThemedPngProps {
  darkSrc: string;
  lightSrc: string;
  alt: string;
  width: number;
  height: number;
  className?: string;
  priority?: boolean;
}

function ThemedPng({
  darkSrc,
  lightSrc,
  alt,
  width,
  height,
  className,
  priority = false,
}: ThemedPngProps) {
  // PNGs (not the filter-heavy SVGs) so the neon glow holds up in every browser.
  // Two <Image>s, toggled by the `dark` class, so light and dark match the theme.
  return (
    <>
      <Image
        src={lightSrc}
        alt={alt}
        width={width}
        height={height}
        priority={priority}
        className={cn("object-contain dark:hidden", className)}
      />
      <Image
        src={darkSrc}
        alt=""
        width={width}
        height={height}
        priority={priority}
        aria-hidden
        className={cn("hidden object-contain dark:block", className)}
      />
    </>
  );
}

interface AppLogoProps {
  variant?: AppLogoVariant;
  size?: AppLogoSize;
  className?: string;
  href?: string;
  linkClassName?: string;
  priority?: boolean;
}

export function AppLogo({
  variant = "mark",
  size = "sm",
  className,
  href,
  linkClassName,
  priority = false,
}: AppLogoProps) {
  let image: ReactNode;

  if (variant === "login") {
    image = (
      <ThemedPng
        darkSrc={APP_LOGIN_LOGO_DARK}
        lightSrc={APP_LOGIN_LOGO_LIGHT}
        alt={PRODUCT_NAME}
        width={600}
        height={600}
        priority={priority}
        className={cn("h-auto w-[min(100%,18.75rem)]", className)}
      />
    );
  } else if (variant === "header") {
    image = (
      <ThemedPng
        darkSrc={APP_HEADER_LOGO_DARK}
        lightSrc={APP_HEADER_LOGO_LIGHT}
        alt={PRODUCT_NAME}
        width={600}
        height={272}
        priority={priority}
        className={cn("h-8 w-auto", className)}
      />
    );
  } else {
    const config = markSizeConfig[size];
    image = (
      <ThemedPng
        darkSrc={APP_MARK_DARK}
        lightSrc={APP_MARK_LIGHT}
        alt={PRODUCT_NAME}
        width={256}
        height={256}
        priority={priority}
        className={cn(config.className, className)}
      />
    );
  }

  if (href) {
    return (
      <Link href={href} className={cn("shrink-0", linkClassName)} aria-label={`${PRODUCT_NAME} home`}>
        {image}
      </Link>
    );
  }

  return image;
}

interface AppBrandHeaderProps {
  size?: AppLogoSize;
  title?: string;
  description?: string;
  className?: string;
  titleClassName?: string;
}

export function AppBrandHeader({
  size: _size = "lg",
  title = PRODUCT_NAME,
  description = "Live TV from your media library",
  className,
  titleClassName = "text-2xl font-semibold tracking-[-0.03em]",
}: AppBrandHeaderProps) {
  return (
    <div className={cn("text-center", className)}>
      <div className="mx-auto flex justify-center">
        <AppLogo variant="login" priority />
      </div>
      {title ? (
        <h1 className={cn("mt-6 text-foreground", titleClassName)}>{title}</h1>
      ) : null}
      {description ? (
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}
