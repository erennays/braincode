import type { SVGProps } from "react";
import braincodeMarkUrl from "../assets/braincode-mark.png";

/** BrainCode mark: 3/4 upper-right flat emoji brain with subtle neural pathways. */
export function BrainCodeLogo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
      <image href={braincodeMarkUrl} width="256" height="256" preserveAspectRatio="xMidYMid meet" />
    </svg>
  );
}
