import { NextRequest, NextResponse } from 'next/server';
import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, collection, addDoc, doc, getDoc } from 'firebase/firestore';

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

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { paymentType, email, phone, amount, shippingAddress, items, eventId, eventTitle } = body;

    if (!paymentType || !amount || (paymentType === 'order' && (!email || !shippingAddress)) || (paymentType === 'ticket' && (!phone || !eventId))) {
      return NextResponse.json({ error: 'Required payment details are missing' }, { status: 400 });
    }

    if (paymentType === 'order') {
      const orderId = `ORD-${Date.now()}`;
      await addDoc(collection(db, 'orders'), {
        id: orderId,
        email,
        phoneNumber: phone || '',
        items: items || [],
        totalAmount: amount,
        shippingAddress,
        status: 'Cash Payment Pending',
        paymentMethod: 'Cash',
        createdAt: new Date().toISOString(),
        statusUpdates: [{
          status: 'Cash Payment Pending',
          timestamp: new Date().toISOString(),
          message: 'Order placed. Payment will be collected in cash on delivery.'
        }]
      });
      return NextResponse.json({ success: true, orderId });
    }

    if (paymentType === 'ticket') {
      const eventSnapshot = await getDoc(doc(db, 'events', eventId));
      const event = eventSnapshot.exists() ? eventSnapshot.data() : {};
      const ticketCode = `GFT-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

      await addDoc(collection(db, 'tickets'), {
        ticketCode,
        eventId,
        eventTitle: event.title || eventTitle || 'GUNFITS Event',
        eventDate: event.date || '',
        eventTime: event.time || '',
        eventLocation: event.location || '',
        phone: phone.toString(),
        amount,
        paymentMethod: 'Cash',
        createdAt: new Date().toISOString(),
        status: 'cash_pending'
      });
      return NextResponse.json({ success: true, ticketCode });
    }

    return NextResponse.json({ error: 'Unsupported payment type' }, { status: 400 });
  } catch (error) {
    console.error('Cash payment route error:', error);
    const message = error instanceof Error ? error.message : 'Could not place cash payment';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
