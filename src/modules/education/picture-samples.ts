/**
 * Ready picture practice for Nursery, LKG and UKG (ADR-0088), in the authoring format. A teacher starts a draft from
 * one and still reviews, approves and publishes it. Also shown at /dev/picture-practice in development.
 */
export type PictureSample = {
  id: string;
  stage: "Nursery" | "LKG" | "UKG";
  title: string;
  language: "en" | "hi";
  body: string;
};

export const PICTURE_SAMPLES: readonly PictureSample[] = [
  {
    id: "nursery-colours-shapes",
    stage: "Nursery",
    title: "Colours, shapes and sizes",
    language: "en",
    body: `Text: Look at the pictures and tap your answer.

Q: Tap the red balloon.
Option: Red
Picture: red balloon
Option: Blue
Picture: blue balloon
Option: Yellow
Picture: yellow balloon
A: Red
Hint: An apple is often this colour.
Feedback: That balloon is another colour. Look for the one like a red apple.

Q: Tap the circle.
Option: Square
Picture: square
Option: Circle
Picture: circle
Option: Triangle
Picture: triangle
A: Circle
Hint: It is round like a ball.
Feedback: That shape has corners. Look for the round one with no corners.

Q: Tap the big fish.
Option: Small
Picture: small fish
Option: Big
Picture: big fish
A: Big
Hint: Which fish takes up more space?
Feedback: That is the small fish. Look for the one that takes up more space.

Q: Tap the cat.
Option: Dog
Picture: dog
Option: Cat
Picture: cat
Option: Fish
Picture: fish
A: Cat
Hint: It says meow.
Feedback: That is another animal. Look for pointed ears and whiskers.`,
  },
  {
    id: "lkg-counting",
    stage: "LKG",
    title: "Count and match",
    language: "en",
    body: `Text: Count slowly. Touch each picture as you count.

Q: How many apples?
Picture: 3 apples
Option: 2
Option: 3
Option: 4
A: 3
Hint: Touch each apple once: one, two, ...
Feedback: Count again and touch each apple only once.

Q: Tap the group of 5 stars.
Option: Group 1
Picture: 3 stars
Option: Group 2
Picture: 5 stars
Option: Group 3
Picture: 4 stars
A: Group 2
Hint: Count the stars in each group.
Feedback: Count that group again, then try the other groups to find five.

Q: Which group has more fish?
Option: Group 1
Picture: 2 fish
Option: Group 2
Picture: 6 fish
A: Group 2
Hint: Count both groups.
Feedback: That group has fewer fish. Count both and find the bigger number.

Q: Which picture starts with B?
Option: Sun
Picture: sun
Option: Ball
Picture: ball
Option: Kite
Picture: kite
A: Ball
Hint: Say each name aloud. B says buh.
Feedback: Say that name slowly and listen to its first sound. Find the one with buh.`,
  },
  {
    id: "ukg-add-patterns",
    stage: "UKG",
    title: "Add, patterns and first letters",
    language: "en",
    body: `Text: Look, think and tap.

Q: 2 red balloons and 3 blue balloons. How many altogether?
Picture: 2 red balloons, 3 blue balloons
Option: 4
Option: 5
Option: 6
A: 5
Hint: Count the red ones, then keep counting the blue ones.
Feedback: Count all the balloons together, touching each one only once.

Q: What comes next?
Picture: red circle, blue square, red circle, blue square, red circle
Option: Red circle
Picture: red circle
Option: Blue square
Picture: blue square
Option: Green triangle
Picture: green triangle
A: Blue square
Hint: Say it aloud: circle, square, circle, square, circle, ...
Feedback: Say the pattern aloud from the start and listen for what follows circle.

Q: Which letter does this start with?
Picture: umbrella
Option: A
Option: U
Option: M
A: U
Hint: Say the name slowly: um-brel-la.
Feedback: Say umbrella slowly and listen to the very first sound.

Q: Which one is different?
Option: Apple
Picture: apple
Option: Banana
Picture: banana
Option: Car
Picture: car
Option: Mango
Picture: mango
A: Car
Hint: Which ones can you eat?
Feedback: You can eat that one. Look for the one that is not a fruit.`,
  },
  {
    id: "ukg-hindi",
    stage: "UKG",
    title: "चित्र देखो और बताओ",
    language: "hi",
    body: `Text: चित्र देखो और सही उत्तर को छुओ।

Q: कितने आम हैं?
Picture: 4 mangoes
Option: ३
Option: ४
Option: ५
A: ४
Hint: हर आम को छूकर गिनो।
Feedback: फिर से गिनो और हर आम को एक ही बार छुओ।

Q: "म" से क्या शुरू होता है?
Option: घर
Picture: house
Option: मछली
Picture: fish
Option: पेड़
Picture: tree
A: मछली
Hint: हर नाम धीरे-धीरे बोलो।
Feedback: नाम धीरे से बोलो और पहली आवाज़ सुनो। "म" वाली आवाज़ ढूँढो।

Q: रात में आसमान में क्या दिखता है?
Option: चाँद
Picture: moon
Option: सूरज
Picture: sun
A: चाँद
Hint: सोते समय खिड़की से बाहर क्या दिखता है?
Feedback: वह दिन में दिखता है। सोचो, रात को क्या चमकता है।`,
  },
];
