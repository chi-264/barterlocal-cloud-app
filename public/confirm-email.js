const title = document.getElementById('confirmationTitle');
const message = document.getElementById('confirmationMessage');
const indicator = document.getElementById('confirmationIndicator');
const continueLink = document.getElementById('confirmationLink');

async function completeEmailConfirmation() {
  try {
    if (!window.supabase) throw new Error('Could not load the authentication service. Please try again.');
    const configResponse = await fetch('/api/config');
    if (!configResponse.ok) throw new Error('Could not load the app configuration.');
    const config = await configResponse.json();
    const client = window.supabase.createClient(config.supabaseUrl, config.supabaseKey);
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      throw new Error('The email link was opened, but we could not start a session. Your email may be confirmed; please sign in to continue.');
    }

    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError) throw userError;
    if (!userData.user?.email_confirmed_at) {
      throw new Error('This email has not been confirmed yet. Open the latest confirmation email and try again.');
    }

    title.textContent = 'Email confirmed!';
    message.textContent = 'You’re signed in. Taking you to BarterLocal…';
    indicator.classList.add('complete');
    window.setTimeout(() => window.location.replace('/'), 1600);
  } catch (error) {
    title.textContent = 'We couldn’t complete confirmation';
    message.textContent = error.message || 'The confirmation link may have expired. Request a new one and try again.';
    indicator.classList.add('failed');
    continueLink.textContent = 'Go to sign in';
    continueLink.href = '/#login';
    continueLink.hidden = false;
  }
}

completeEmailConfirmation();
