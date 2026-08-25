import { NextRequest, NextResponse } from 'next/server';
import { getFirestore, collection, addDoc } from 'firebase/firestore';
import { initializeApp, getApps } from 'firebase/app';

const firebaseConfig = {
  apiKey: "AIzaSyBPLVqZ_CgguwH9W_yaCWiQiz2nzGniBZM",
  authDomain: "gunfits.firebaseapp.com",
  projectId: "gunfits",
  storageBucket: "gunfits.firebasestorage.app",
  messagingSenderId: "841263994035",
  appId: "1:841263994035:web:124e56aa1caff4fa3d8cc6"
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const db = getFirestore(app);

const MPESA_CONFIG = {
  consumerKey: process.env.MPESA_CONSUMER_KEY,
  consumerSecret: process.env.MPESA_CONSUMER_SECRET || 'Q0j5LHBg1fDJSPg44nm4cJWbBukaPTtzArJpl97nyAChHhI1egAoiZ3k7Z1713Hx',
  shortCode: process.env.MPESA_SHORTCODE || '174379',
  passkey: process.env.MPESA_PASSKEY,
  callbackUrl: process.env.MPESA_CALLBACK_URL || 'https://gunfits-react.vercel.app/api/mpesa/callback',
};

// Get M-Pesa Access Token
async function getAccessToken(): Promise<string> {
  try {
    const auth = Buffer.from(
      `${MPESA_CONFIG.consumerKey}:${MPESA_CONFIG.consumerSecret}`
    ).toString('base64');

    const response = await fetch(
      'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials',
      {
        method: 'GET',
        headers: {
          Authorization: `Basic ${auth}`,
        },
      }
    );

    const data = await response.json();
    return data.access_token;
  } catch (error) {
    console.error('Error getting access token:', error);
    throw new Error('Failed to get M-Pesa access token');
  }
}

// Generate timestamp
function generateTimestamp(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const date = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return `${year}${month}${date}${hours}${minutes}${seconds}`;
}

// Generate password
function generatePassword(shortCode: string, passkey: string, timestamp: string): string {
  const str = shortCode + passkey + timestamp;
  return Buffer.from(str).toString('base64');
}

// STK Push Request
async function initiateSTKPush(phoneNumber: string, amount: number, orderId: string): Promise<any> {
  try {
    const accessToken = await getAccessToken();
    const timestamp = generateTimestamp();
    const password = generatePassword(MPESA_CONFIG.shortCode as string, MPESA_CONFIG.passkey as string, timestamp);

    // Format phone number (add 254 for Kenya if needed)
    const formattedPhone = phoneNumber.startsWith('254')
      ? phoneNumber
      : '254' + phoneNumber.replace(/^0/, '');

    const payload = {
      BusinessShortCode: MPESA_CONFIG.shortCode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: Math.floor(amount),
      PartyA: formattedPhone,
      PartyB: MPESA_CONFIG.shortCode,
      PhoneNumber: formattedPhone,
      CallBackURL: MPESA_CONFIG.callbackUrl,
      AccountReference: orderId,
      TransactionDesc: `GUNFITS Order ${orderId}`,
    };

    const response = await fetch(
      'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    const data = await response.json();

    if (data.ResponseCode === '0') {
      return {
        success: true,
        checkoutRequestID: data.CheckoutRequestID,
        responseCode: data.ResponseCode,
        responseDescription: data.ResponseDescription,
      };
    } else {
      throw new Error(data.errorMessage || 'STK Push failed');
    }
  } catch (error) {
    console.error('STK Push error:', error);
    throw error;
  }
}

export async function POST(request: NextRequest) {
  try {
    const { email, phoneNumber, amount, shippingAddress, items, firstName, lastName } = await request.json();

    if (!phoneNumber || !amount || !email) {
      return NextResponse.json(
        { error: 'Phone number, amount, and email are required' },
        { status: 400 }
      );
    }

    // Create order in Firestore first
    const orderId = `ORD-${Date.now()}`;
    
    try {
      // Initiate STK Push
      const stkResponse = await initiateSTKPush(phoneNumber, amount, orderId);

      // Save order to Firestore
      await addDoc(collection(db, 'orders'), {
        id: orderId,
        email,
        phoneNumber,
        items: items || [],
        totalAmount: amount,
        shippingAddress: shippingAddress || '',
        firstName: firstName || '',
        lastName: lastName || '',
        status: 'Pending Payment',
        mpesaCheckoutRequestID: stkResponse.checkoutRequestID,
        createdAt: new Date().toISOString(),
        statusUpdates: [
          {
            status: 'Pending Payment',
            timestamp: new Date().toISOString(),
            message: 'STK Push sent to phone',
          },
        ],
      });

      return NextResponse.json({
        success: true,
        orderId,
        message: 'STK Push sent to your phone. Enter your M-Pesa PIN to complete payment.',
        checkoutRequestID: stkResponse.checkoutRequestID,
      });
    } catch (stkError: any) {
      return NextResponse.json(
        {
          error: 'Payment processing failed',
          details: stkError.message,
        },
        { status: 400 }
      );
    }
  } catch (error: any) {
    console.error('STK Push route error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to process payment' },
      { status: 500 }
    );
  }
}