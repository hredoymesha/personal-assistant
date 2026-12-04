import { redirectSystemPath } from '../src/app/+native-intent';
import { parseAuthorizationParameters, redirectParams } from '../src/services/googleAuth';

describe('Google sign-in link on Android', () => {
  it('keeps the router off the sign-in link while the app is open', () => {
    expect(redirectSystemPath({ path: 'com.assistant.personal:/oauthredirect?code=a&state=b', initial: false })).toBeNull();
    expect(redirectSystemPath({ path: '/oauthredirect?code=a&state=b', initial: false })).toBeNull();
  });

  it('opens Settings when the link starts the app', () => {
    expect(redirectSystemPath({ path: 'com.assistant.personal:/oauthredirect?code=a', initial: true })).toBe('/settings');
  });

  it('leaves every other link alone', () => {
    expect(redirectSystemPath({ path: '/money', initial: false })).toBe('/money');
    expect(redirectSystemPath({ path: 'personalassistant://cycle', initial: true })).toBe('personalassistant://cycle');
  });

  it('reads the code and state from the returned link', () => {
    const params = redirectParams('com.assistant.personal:/oauthredirect?state=xyz&iss=https%3A%2F%2Faccounts.google.com&code=4%2F0AUn6&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.file');
    expect(params).toMatchObject({ state: 'xyz', code: '4/0AUn6', scope: 'https://www.googleapis.com/auth/drive.file' });
    expect(parseAuthorizationParameters(params, 'xyz')).toEqual({ code: '4/0AUn6' });
  });

  it('still refuses a link whose state does not match', () => {
    expect(() => parseAuthorizationParameters(redirectParams('x:/oauthredirect?state=other&code=c'), 'xyz')).toThrow('state validation');
    expect(redirectParams('x:/oauthredirect')).toEqual({});
  });
});
