import { useMemo } from "react";
import qrcode from "qrcode-generator";

export default function InvitationCode({ link, alt }: { link: string; alt: string }) {
  const src = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    return qr.createDataURL(5);
  }, [link]);
  return <img className="invitation-code" src={src} alt={alt} />;
}
