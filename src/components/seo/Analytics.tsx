import Script from "next/script";
import { site } from "@/config/site";

/**
 * Google Analytics 4, only when NEXT_PUBLIC_GA_ID is set at build time (e.g. in Vercel's
 * environment variables). With no id, nothing is loaded and no cookies are set.
 */
export function Analytics() {
  const id = site.gaId;
  if (!/^G-[A-Z0-9]+$/.test(id)) return null;
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="afterInteractive" />
      <Script id="ga-init" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${id}',{anonymize_ip:true});`}
      </Script>
    </>
  );
}
