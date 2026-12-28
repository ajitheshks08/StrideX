// Checkout charges shared by the cart, checkout and product pages
export const FREE_SHIPPING_THRESHOLD = 1999;
export const STANDARD_SHIPPING_FEE = 99;
export const HANDLING_FEE = 29;
export const COD_MAX_ORDER_AMOUNT = 5000;

// Charges depend on the item total before any coupon
export const getOrderCharges = (subtotal) => {
  if (subtotal <= 0) return { shippingCharge: 0, handlingFee: 0 };
  return {
    shippingCharge: subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_SHIPPING_FEE,
    handlingFee: HANDLING_FEE
  };
};
