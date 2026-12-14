// TODO(Copilot): המשתמש המחובר, מהכניסה של Microsoft Entra. ההערות באנגלית, כי הקובץ נכתב בשביל קופיילוט.
//
// Return { email, name } for the signed-in user:
//   email: the user's primary SMTP address (Office 365 Users connector, "my profile": `mail`, falling back to `userPrincipalName`),
//          lower case. It is the key of the `users` list and must match the addresses already stored there.
//   name:  the display name (`displayName`). Used only when a new user registers, and for the integration manager's first entry.
// Call the connector once per page load. Throw if there is no signed-in user; the app then shows its error screen.
// Do not cache the result in localStorage. Do not build raw HTTP requests; use the generated Office 365 Users connector service.
export async function signedInUser() {
  throw Object.assign(new Error('TODO(Copilot): identity.signedInUser'), { code: 'not_implemented' });
}
