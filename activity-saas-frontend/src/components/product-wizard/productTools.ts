import { createContext, useContext, useMemo } from 'react';

// Only staff editing on behalf of a vendor need an explicit vendor scope.
export const ProductToolVendor = createContext<string | undefined>(undefined);

export function useProductToolPath() {
  const vendorId = useContext(ProductToolVendor);
  return useMemo(() => (path: string) => vendorId
    ? path + (path.includes('?') ? '&' : '?') + 'vendorId=' + encodeURIComponent(vendorId)
    : path, [vendorId]);
}
