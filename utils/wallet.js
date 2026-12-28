import User from '../models/User.js';
import WalletTransaction from '../models/WalletTransaction.js';

// Changes the store credit balance and saves the matching wallet history entry together
const changeWalletBalance = async ({ type, userId, amount, source, note, orderId, session }) => {
  const cleanAmount = Math.round(Number(amount || 0) * 100) / 100;
  if (cleanAmount <= 0) return null;

  const sessionOpt = session ? { session } : {};
  const change = type === 'DEBIT' ? -cleanAmount : cleanAmount;
  const filter =
    type === 'DEBIT' ? { _id: userId, storeCredit: { $gte: cleanAmount } } : { _id: userId };

  const updatedUser = await User.findOneAndUpdate(
    filter,
    { $inc: { storeCredit: change } },
    { returnDocument: 'after', ...sessionOpt }
  );
  if (!updatedUser) {
    throw new Error(type === 'DEBIT' ? 'INSUFFICIENT_WALLET' : 'USER_NOT_FOUND');
  }

  const balanceAfter = Math.max(0, Math.round(Number(updatedUser.storeCredit || 0) * 100) / 100);

  try {
    await WalletTransaction.create(
      [{ userId, type, amount: cleanAmount, balanceAfter, source, note, orderId }],
      sessionOpt
    );
  } catch (error) {
    // Without a transaction, put the balance back so it always matches the history
    if (!session) {
      await User.updateOne({ _id: userId }, { $inc: { storeCredit: -change } });
    }
    throw error;
  }

  return balanceAfter;
};

export const creditWallet = ({ userId, amount, source, note = '', orderId = null, session = null }) =>
  changeWalletBalance({ type: 'CREDIT', userId, amount, source, note, orderId, session });

export const debitWallet = ({ userId, amount, source, note = '', orderId = null, session = null }) =>
  changeWalletBalance({ type: 'DEBIT', userId, amount, source, note, orderId, session });
