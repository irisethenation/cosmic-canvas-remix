import * as React from 'npm:react@18.3.1'
import { Body, Button, Container, Head, Heading, Html, Preview, Text } from 'npm:@react-email/components@0.0.22'

// Not registered yet: add this template to registry.ts as 'mailbox-ready' once the
// email sending domain is set up. Never include a password in this email.
interface Props {
  name?: string
  onboardingUrl?: string
  courseUrl?: string
  vaultUrl?: string
  webmailUrl?: string
  mailbox?: string
}

const Email = ({ name, onboardingUrl, courseUrl, vaultUrl, webmailUrl, mailbox }: Props) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>Your student mailbox is ready to use.</Preview>
    <Body style={main}>
      <Container style={container}>
        <Text style={brand}>iRise Academy</Text>
        <Heading style={h1}>Your student mailbox is ready</Heading>
        <Text style={text}>{name ? `Hi ${name},` : 'Hi,'}</Text>
        <Text style={text}>{mailbox ? `Your student mailbox ${mailbox} is now active.` : 'Your student mailbox is now active.'}</Text>
        <Text style={text}>Sign in to webmail with that address and the password you chose during onboarding. We never store or send your password.</Text>
        {webmailUrl ? <Button style={button} href={webmailUrl}>Open webmail</Button> : null}
        <Text style={small}>Educational purposes only. No legal advice. No representation. Use at your own discretion.</Text>
      </Container>
    </Body>
  </Html>
)

export const template = {
  component: Email,
  subject: 'Your student mailbox is ready',
  displayName: 'Mailbox ready',
  previewData: {
    name: 'Jane',
    onboardingUrl: 'https://course.irise.academy/onboarding',
    courseUrl: 'https://course.irise.academy',
    vaultUrl: 'https://files.irise.academy',
    webmailUrl: 'https://mail.beneficialtitleowner.com/',
    mailbox: 'jane.smith@beneficialtitleowner.com',
  },
}

const main = { backgroundColor: '#ffffff', fontFamily: 'Arial, sans-serif' }
const container = { padding: '24px 28px', maxWidth: '560px' }
const brand = { fontSize: '12px', letterSpacing: '2px', color: '#7c3aed', fontWeight: 'bold' as const, textTransform: 'uppercase' as const }
const h1 = { fontSize: '24px', color: '#1f1b2e', margin: '8px 0 16px' }
const text = { fontSize: '15px', lineHeight: '24px', color: '#3b3650' }
const small = { fontSize: '12px', lineHeight: '18px', color: '#8a86a0', marginTop: '28px' }
const button = { backgroundColor: '#7c3aed', color: '#ffffff', borderRadius: '8px', padding: '12px 20px', fontSize: '15px', textDecoration: 'none', display: 'inline-block', marginRight: '8px', marginTop: '8px' }
